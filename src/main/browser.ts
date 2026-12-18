import { randomUUID } from "node:crypto";
import { planSetupTabClose } from "../shared/bramble-setup-close";
import {
  MAX_SAVED_TAB_TITLE,
  normalizeTabScroll,
  type SavedTabScroll,
} from "../shared/window-session";
import {
  capturePageWithin,
  nativeImagePixelSize,
  nativeImagePixelWidthToDip,
} from "./capture-page";
import { applyPageViewFrame } from "./page-view-frame";
import {
  IS_MAC,
  TAB_COMMAND_SHORTCUTS,
  tabMenuAccelerator,
  type CommandShortcut,
  type TabCommand,
} from "./browser/tab-command-definitions";
export { TAB_COMMAND_SHORTCUTS };
export type { TabCommand };
import {
  shouldHandOffSignIn,
  signInContinueUrl,
} from "./google-webkit-sign-in-policy.ts";
import {
  hasGoogleSessionCookie,
  isWebKitGoogleSignInAvailable,
  runWebKitGoogleSignIn,
} from "./google-webkit-sign-in";
import {
  isTorBoxLoginUrl,
  isTorBoxSessionCookie,
  isTorBoxUrl,
  TORBOX_COOKIE_DOMAIN,
  TORBOX_LOGIN_URL,
} from "../shared/webkit-login.ts";
import { isWebKitLoginAvailable, runWebKitLogin } from "./webkit-login";
import { Buffer } from "node:buffer";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  clipboard,
  dialog,
  Menu,
  powerMonitor,
  screen,
  WebContentsView,
  type BaseWindow,
  type ContextMenuParams,
  type Event,
  type MenuItemConstructorOptions,
  type WebContents,
  type WebFrameMain,
} from "electron";
import { PAGE_FRAME_RADIUS } from "../shared/sidebar-card";
import type {
  BrowserBounds,
  BrowserFindState,
  BrowserState,
  BrowserTabSleep,
  BrowserTabSummary,
  SearchEngineId,
  TabSleepMinutes,
} from "../shared/types";
import {
  planExtensionTabReveal,
  type ExtensionTabRecord,
} from "../shared/extension-tabs";
import {
  DEFAULT_SEARCH_ENGINE,
  externalProtocolScheme,
  getSearchHomepage,
  isBrowserTabSleeping,
  isNavigableUrl,
  isPageSafeExternalScheme,
  isYouTubeUrl,
  pageMadeUrlKind,
  pageNavigationDisposition,
  resolveExternalProtocolTarget,
  resolveNavigationTarget,
  SURFFISH_QUICK_LINKS_URL,
  typedHttpsFallbackUrl,
} from "../shared/navigation";
import {
  normalizeSettingsTarget,
  parseSettingsUrl,
  SETTINGS_TAB_TITLE,
  settingsSiteOrigin,
  SURFFISH_SETTINGS_URL,
  type SettingsTarget,
} from "../shared/settings-tab";
import {
  DEFAULT_TAB_SLEEP_MINUTES,
  isTabSleepMinutes,
  MAX_CACHED_FAVICON_BYTES,
  normalizeCachedFaviconDataUrl,
  normalizeFaviconUrl,
  normalizeHttpOrigin,
} from "../shared/persistence";
import { cleanLinkUrl } from "../shared/clean-link";
import {
  isPinchZoomed,
  zoomActionForWheel,
  type PageZoomAction,
} from "../shared/zoom";
import {
  getBrowsingHistory,
  recordBrowsingVisit,
  removeBrowsingHistoryUrl,
  updateLatestVisitFavicon,
  updateLatestVisitTitle,
} from "./history";
import {
  BROWSER_SESSION_PARTITION,
  PRIVATE_SESSION_PARTITION as PRIVATE_PARTITION,
  clearPageSessionData,
  clearPrivateSession,
  getBrowserSession,
  getPageSession,
  getPrivateSession,
  whenPageSessionReady,
} from "./browser-session";
import {
  getSpace,
  getSpacesSettings,
  partitionForSpaceId,
  saveSpacesSettings,
  spacesEnabled,
} from "./spaces-store";
import { forgetSessionCookieSnapshot } from "./session-cookies";
import {
  adjacentSpaceId,
  DEFAULT_SPACE_ID,
  placeRestoredTabs,
  removeSpace,
  resolveSpaceId,
  spaceIdAtNumber,
  type SavedWindowSpaces,
  type SpacesSnapshot,
} from "../shared/spaces";
import { forgetPrivateDownloads } from "./downloads";
import { newTabBackgroundOnOpen } from "./new-tab-backgrounds";
import {
  forgetSavedTabHistories,
  getBrowserNewTabPage,
  getBrowserNewTabPinnedSites,
  getBrowserNewTabPreferences,
  getBrowserPreferencesSnapshot,
  getBrowserSiteFaviconCache,
  getCachedBrowserSiteFavicon,
  getBrowserSiteSettings,
  getBrowserTabSleepMinutes,
  canToggleBrowserPinnedSite,
  isBrowserPinnedSite,
  saveBrowserWindowsSession,
  saveBrowserSiteFavicon,
  toggleBrowserPinnedSite,
} from "./browser-persistence";
import type { SavedWindowState } from "../shared/window-geometry";
import { toggleBookmarksBar } from "./bookmarks-bar";
import {
  bookmarkPage,
  bookmarkPagesInNewFolder,
  getBookmarksSnapshot,
  isUrlBookmarked,
  recordBookmarkFavicon,
  removeBookmarksForUrl,
} from "./bookmarks";
import { showBrowserContextMenu } from "./context-menu";
import {
  dispatchExtensionCommand,
  dispatchExtensionOmniboxInput,
} from "./extension-api-host";
import { translateInPlace } from "./translation-service";
import { getBrowserTranslationTarget } from "./browser-persistence";
import { isShowingPdf, printPdf } from "./pdf-viewer";
import {
  tabHoldsMediaSession,
  tabMediaHoldRecheckMs,
  trackTabMediaSession,
} from "./media-session-keeper";
import { trackTabMedia, tabPlayedMedia } from "./tab-media";
import { tabAudioState, trackTabAudio } from "./tab-audio";
import { tabAudioIndicator } from "../shared/tab-audio";
import {
  forgetPrivateTabVolumes,
  pushTabVolume,
  setTabVolumeHost,
  setTabVolumeLevel,
  tabVolumeForUrl,
} from "./tab-volume";
import {
  formatTabVolume,
  stepTabVolume,
  TAB_VOLUME_COMMAND_STEP,
} from "../shared/tab-volume";
import {
  attachPdfEditor,
  confirmDiscardPdfEdits,
  getPdfEditorSession,
  pdfEditorPreloadPath,
  sendPdfEditorCommand,
} from "./pdf-editor";
import {
  inMemoryPdfName,
  isEditablePdfSource,
  isInMemoryPdfSource,
  isPdfEditorUrl,
  PDF_EDITOR_URL,
  pdfEditorTabTitle,
  pdfNameFromUrl,
} from "../shared/pdf-editor";
import { isLocalDocumentUrl } from "../shared/external-links";
import { normalizeBookmarkUrl } from "../shared/bookmarks";
import { openExternalProtocol } from "./external-protocol";
import { isBrambleExtensionUrl } from "./bramble-poc-adapter";
import {
  attachNetworkInspector,
  detachNetworkInspector,
} from "./network-inspector";
import { createBroadcastQueue } from "../shared/tab-broadcast";
import {
  sendStateToWindowRenderers,
  sendTabsToWindowRenderers,
  setTabResyncHandler,
} from "./tab-broadcast";
import {
  activeTabSinceFor,
  captureLocalNewTabPage,
  focusVisibleShellPage,
  setSettingsSectionOpener,
  getBrowserChromeState,
  getMainRendererOrigin,
  getShellWindowFor,
  getWindowRenderers,
  handleBrowserPageMouseEvent,
  isFocusAddressShortcut,
  noteActiveTabForHistoryPanel,
  sendFocusAddressToVisibleRenderer,
  sendToMainWindowRenderers,
  sendToToolbarRenderer,
  sendToVisibleToolbarSurface,
  sendToWindowRenderers,
  setBrowserChromeState,
  setBrowserPageIsLocalNewTab,
  getBrowserSidebarPushStyle,
  getBrowserSwipeSlidesPage,
} from "./browser-shell";
import {
  attachPagePopups,
  type PagePopupHost,
  userPopupResponse,
} from "./page-popups";
import {
  bindContentsToWindow,
  browserWindowNumber,
  currentBrowserWindow,
  focusedBrowserWindow,
  lastFocusedBrowserWindow,
  notifyBrowserWindowsChanged,
  runInWindow,
} from "./window-scope";
import { handleCommandPaletteShortcut } from "./command-palette";
import { getCustomSearchEngines, resolveAddressInput } from "./search-keywords";
import {
  buildFavouriteQuickLinks,
  buildFrequentSites,
  type QuickLinkSite,
} from "../shared/quick-links";
import { noteLinkHover } from "./preconnect";
import {
  cancelOtherTabPrewake,
  cancelTabPrewake,
  startTabPrewake,
  takeTabPrewake,
} from "./tab-prewake";
import {
  inputMayChangePage,
  restorableSleepHistory,
} from "../shared/wake-snapshot";
import {
  effectiveSleepMinutes,
  resumeStaggerMs,
  TAB_FREEZE_GRACE_MS,
  tabIsOnScreen,
  timedSleepApplies,
  timedSleepDelayMs,
} from "../shared/tab-sleep";
import { UNSAVED_FORM_PROBE } from "../shared/memory-saver";
import {
  forgetTabHistoryEntries,
  forgottenEntryIndexes,
  type SavedTabHistory,
  type TabHistoryForget,
} from "../shared/tab-history";
import {
  dropPrivateWakeSnapshots,
  dropWakeSnapshot,
  endWakeSnapshot,
  moveWakeSnapshot,
  endWakeSnapshotForTab,
  hasWakeSnapshot,
  keepWakeSnapshot,
  presentWakeSnapshot,
  presentWakeSnapshotAtStartup,
} from "./wake-snapshot";
import {
  forgetWakeSnapshotOnDisk,
  pruneWakeSnapshotsOnDisk,
} from "./wake-snapshot-disk";
import {
  avoidLinkStatusPointer,
  destroyLinkStatus,
  flashLinkStatus,
  hideLinkStatus,
  showLinkStatus,
} from "./link-status";
import { addLinkToReadingList, addTabToReadingList } from "./reading-list-ipc";
import { copyImageAtPoint, isCopyImageClick } from "./copy-image";
import { onPermissionDenied } from "./proxy";
import { noteTabLoadError, tabLoadError } from "./load-errors";
import {
  isAbortedNavigation,
  parseLoadError,
  shouldShowFullPageError,
  type BrowserLoadError,
  type NavigateResult,
} from "../shared/navigation-errors";
import { attachTabSafety } from "./safety";
import {
  noteTypedHttpsUpgrade,
  onContinuedHttpChanged,
} from "./https-only-mode";
import {
  getTabInterstitial,
  onTabInterstitialChanged,
} from "./tab-interstitials";
import {
  forgetCertificateState,
  onCertificateStateChanged,
  pageSecurityFor,
} from "./certificates";
import { isTabCrashed, recoverCrashedTabOnActivate } from "./tab-health";
import {
  createPermissionToastThrottle,
  permissionDeniedMessage,
} from "../shared/site-permissions";
import {
  startMacTrackpadSwipe,
  stopMacTrackpadSwipe,
  type MacTrackpadPinchPhase,
  type MacTrackpadSwipeBeginRequest,
  type MacTrackpadSwipeDirection,
} from "./mac-trackpad-swipe";
import {
  isPageHeldForCapture,
  setPageViewOnScreen,
  type TabProcessEntry,
} from "./tab-visibility";
import {
  framePageArea,
  initialPageViewBounds,
  PAGE_FRAME_GAP,
  pageViewBounds,
  pushedPageRect,
} from "../shared/page-view-bounds";
import { restoredTabInactiveSince } from "./tab-archive-store";
import type { TabArchiveCandidate } from "../shared/tab-archive";
import {
  attachScreenshots,
  detachScreenshots,
  takeScreenshot,
} from "./screenshot";
import {
  attachReaderDetection,
  attachReaderHost,
  readerStateFor,
  readerViewFor,
  toggleReaderMode,
} from "./reader-mode";
import {
  controlReadAloud,
  readAloudEnabled,
  readAloudFromPage,
  readAloudMenuState,
} from "./read-aloud-feature";
import { canOfferReadAloud } from "../shared/read-aloud-gate";
import { canWatchPage, watchPageFromTab } from "./page-watchers-feature";
import {
  createSplitGroup,
  encodeSessionSplits,
  noteRecentTab,
  orderTabsForSplits,
  pickLastUsedTab,
  removeTabFromSplits,
  replaceSplitPane,
  resizeSplitAt,
  splitDropSide,
  splitGroupOf,
  splitInfoFor,
  splitMoveFocusId,
  splitPaneRects,
  swapSplitPanes,
  MAX_SPLIT_PANES,
  type SavedSplit,
  type SplitGroup,
} from "../shared/split-view";
import {
  notifySplitPagePointer,
  setSplitSurfaceHandlers,
  updateSplitSurface,
} from "./split-view-surface";
import {
  createTabGroup,
  encodeSessionTabGroups,
  normalizeTabGroups,
  tabGroupInfoFor,
  tabGroupLabel,
  updateTabGroup,
  TAB_GROUP_COLORS,
  type SavedTabGroup,
  type TabGroup,
} from "../shared/tab-groups";
import { backgroundTabInsertIndex } from "../shared/tab-insertion";
import {
  emitGlanceLinkHover,
  glanceShiftClickEnabled,
  isGlanceOpenIn,
  noteGlanceWindowState,
  openGlance,
  setGlanceHost,
  zoomOpenGlance,
  type GlanceSource,
} from "./glance-entry";
import {
  applySavedPageZoom,
  enablePagePinchZoom,
  forgetPrivatePageZoom,
  stepPageZoom,
} from "./page-zoom";
import {
  dropBrowserTabOnMiniWindow,
  focusMiniWindowAddress,
  getMiniWindowSettings,
  noteMiniWindowChanged,
  openMiniWindowNewTab,
  popOutTabToMenuBar,
  popOutTabToMiniWindow,
  returnMiniWindowToBrowser,
  setMiniWindowHost,
  type MiniWindowTabAudio,
} from "./mini-window-entry";
import { canPopOutUrl } from "../shared/mini-window";
import {
  miniReturnBeforeId,
  miniTabOrigin,
  moveTabId,
  sidebarDropBeforeId,
  type MiniTabOrigin,
  type SidebarRowHit,
} from "../shared/mini-window-tab-drag";
import { isGlanceableUrl, isShiftClickLinkOpen } from "../shared/glance";
import { pinStepBeforeId } from "../shared/pinned-reorder";
import {
  setOmniboxPrerenderHost,
  takeOmniboxPrerender,
  type PrerenderTabHistory,
} from "./omnibox-prerender";
import {
  isNavHistoryTarget,
  navHistoryMenu,
  type BrowserNavHistoryMenu,
  type NavHistoryDirection,
  type NavHistoryOpenDisposition,
} from "../shared/nav-history-menu";
import {
  attachTabOverview,
  closeTabOverview,
  detachTabOverview,
  getTabOverviewContentsId,
  getTabOverviewContentsIds,
  getTabOverviewSelectedId,
  getTabOverviewState,
  moveTabOverviewSelection,
  isTabOverviewOpen,
  openTabOverview,
  setTabOverviewProgress,
  settleTabOverview,
  toggleTabOverview,
  type TabOverviewItem,
} from "./tab-overview";

export const START_PAGE = "https://online.bonjourr.fr/";
interface BrowserTab {
  id: string;
  /** The window the tab is in; changes when the tab is moved to another window. */
  win: BrowserWindowState;
  view: WebContentsView | null;
  faviconUrl: string | null;
  /** The icon URL the page last reported that `faviconUrl` shows (its http URL; `faviconUrl` may be its cached data: copy). */
  faviconSource: string | null;
  faviconRevision: number;
  error: string | null;
  downloadStartedForCurrentLoad: boolean;
  pauseAutoplayUntilVisited: boolean;
  lastUrl: string;
  pendingUrl: string;
  pinned: boolean;
  inactiveSince: number | null;
  sleepTimer: ReturnType<typeof setTimeout> | null;
  /** Why the tab has no view (null: never loaded this run, i.e. restored). Cleared when it loads. */
  sleep: BrowserTabSleep | null;
  pageScrollEdges: BrowserPageScrollEdges;
  /** visualViewport.scale reported by the page; above 1 means the user pinch-zoomed in. */
  pageScale: number;
  /** Extension origin (chrome-extension://id/) when this tab hosts an extension UI page. */
  extensionPageOrigin: string | null;
  extensionPreloadPath: string | null;
  extensionPageOwner: ExtensionPageOwner | null;
  /** Private tab: in-memory session, never saved to history, the session file or the favicon cache. */
  isPrivate: boolean;
  /** The built-in viewer is showing a PDF (refreshed on frame loads so the toolbar can offer Edit PDF). */
  showingPdf: boolean;
  /** Opened by a page for a blob:/data: URL: closes again if all it did was start a download (as in Chrome). */
  closeIfOnlyDownload?: boolean;
  /** Set while the tab shows the PDF editor instead of the page; the view then runs on the editor session. */
  pdfEditor: PdfEditorTabState | null;
  /** Back/forward list to restore instead of a plain load (a tab brought back from the archive). */
  restoreHistory: { entries: Electron.NavigationEntry[]; index: number } | null;
  /** The Space the tab is in (shared/spaces.ts); always Default while Spaces are off. */
  spaceId: string;
  /** Tab group (BrowserWindowState.groups), or null. */
  groupId: string | null;
  /** Tab volume 0..1 (tab-volume.ts) and the site it belongs to; follows the tab across windows and sleep. */
  volume: number;
  volumeOrigin: string | null;
  /**
   * The page's last title and the URL it was for: what a sleeping or not-yet-loaded tab shows
   * (instead of its hostname) and what the session saves, so titles survive sleep and restarts.
   */
  savedTitle: { url: string; title: string } | null;
}

interface PdfEditorTabState {
  /** The PDF's own http(s)/file URL; what the tab reports, persists and goes back to. */
  sourceUrl: string;
  name: string;
  dirty: boolean;
  /**
   * A page-made blob:/data: PDF can't be loaded again from main, so its original view is kept
   * (hidden, off screen) while the editor is open: the editor reads the bytes from it, and Back to
   * viewer puts it back as it was.
   */
  sourceView?: WebContentsView | null;
}

/** Who opened an extension UI tab: Bramble's own integration or a Chrome Web Store extension. */
export type ExtensionPageOwner = "bramble" | "web-store";
interface BrowserPageScrollEdges {
  canScrollLeft: boolean;
  canScrollRight: boolean;
}
interface ActiveMacTrackpadSwipe {
  contents: WebContents;
  tabId: string;
  direction: MacTrackpadSwipeDirection;
  token: number;
}
const UNKNOWN_PAGE_SCROLL_EDGES: BrowserPageScrollEdges = {
  canScrollLeft: true,
  canScrollRight: true,
};
const MAC_SWIPE_BEGIN_CHANNEL = "browser:mac-trackpad-swipe:begin";
const MAC_SWIPE_PROGRESS_CHANNEL = "browser:mac-trackpad-swipe:progress";
const MAC_SWIPE_END_CHANNEL = "browser:mac-trackpad-swipe:end";
const MAC_SWIPE_RESET_CHANNEL = "browser:mac-trackpad-swipe:reset";
export const BACKGROUND_YOUTUBE_AUTOPLAY_ALLOW_CHANNEL =
  "browser:background-youtube-autoplay:allow";
const MAC_SWIPE_SETTLE_MS = 180;
const MAC_SWIPE_DEBUG = process.env.SURFFISH_SWIPE_DEBUG === "1";
interface FindState {
  tabId: string | null;
  open: boolean;
  text: string;
  result: BrowserFindState["result"];
}

/** One browser window: its tabs (in sidebar order) and the per-window page state. */
interface BrowserWindowState {
  window: BaseWindow;
  tabs: BrowserTab[];
  activeTabId: string | null;
  /** Page area in window coordinates (where the active site view sits). */
  browserBounds: BrowserBounds;
  /**
   * The page area as the content renderer measured it (its viewport), before the frame insets it:
   * browserBounds is the page card derived from it (shared/page-view-bounds.ts framePageArea).
   */
  pageArea?: BrowserBounds;
  /** Where the browser frame's left side ends for live pages, or null for no frame (pageFrameLeft). */
  pageFrameLeft?: number | null;
  /** Where the browser frame's right side ends for live pages (docked shelf width, 0 when none). */
  pageFrameRight?: number;
  /** Window fullscreen over a live page: the page fills the window (browser-shell.ts). */
  pageFillsWindow?: { width: number; height: number } | null;
  /**
   * How far the hover panel pushes the page card's left edge right of `browserBounds` (browser-shell.ts
   * syncPageSlide): the views shrink from the left, `browserBounds` stays the frame's rect.
   */
  pageSlideX?: number;
  /** While the hover panel moves: the open push a resizing page card holds its width at. */
  pageSlideHold?: number | null;
  findState: FindState;
  confirmingWindowClose: boolean;
  /** Private window: every new tab in it is private, and it is never saved to the session. */
  isPrivate: boolean;
  /** Split views in this window; the active tab is the focused pane of the one on screen (see split-view.ts). */
  splits: SplitGroup[];
  /** Tab ids, most recently activated first ("split with last used tab"). */
  recentTabIds: string[];
  /** The Space this window shows; the sidebar lists only its tabs. */
  activeSpaceId: string;
  /** Last active tab per Space, so switching back lands where you were. */
  spaceActiveTabs: Map<string, string>;
  /** Tab groups in this window (shared/tab-groups.ts has the rules). */
  groups: TabGroup[];
  /**
   * A mini window (mini-window.ts): a small always-on-top window holding one tab (or, with grouping
   * 'tabs', a collection of them), with no shell surfaces. It is not a registered browser window, so
   * "the current window" never resolves to it; tabs it would open go to a normal window
   * (browserTargetForMini). Every tab in it counts as on screen (never slept, discarded or archived).
   */
  mini: boolean;
  /** Mini window only: the window its first tab came from (Return to Browser's fallback; each tab's own is in miniTabHomes). */
  miniHome: BrowserWindowState | null;
}
const windowStates: BrowserWindowState[] = [];
/** Windows hidden or minimized: their tabs count as off screen for sleep, discard and archive. */
const screenOffWindows = new WeakSet<BaseWindow>();
let selectedSearchEngine: SearchEngineId = DEFAULT_SEARCH_ENGINE;
let tabSleepMinutes: TabSleepMinutes = DEFAULT_TAB_SLEEP_MINUTES;
let activeMacTrackpadSwipe: ActiveMacTrackpadSwipe | null = null;
let nextMacTrackpadSwipeToken = 0;
const tabThumbnails = new Map<string, string>();
// Every New Tab looks the same, so one snapshot stands in for any that were never on screen.
let newTabThumbnail: string | null = null;
const THUMBNAIL_WIDTH = 640;
/** When each tab last came on screen as the active tab (wake snapshots skip tabs only passed through). */
const tabShownAt = new WeakMap<BrowserTab, number>();
/** A tab must have been the active tab this long before leaving for its picture to be kept (wake-snapshot.ts). */
const WAKE_SNAPSHOT_MIN_SHOWN_MS = 400;
/**
 * Leaving a tab captures it (capturePage) and encodes an overview thumbnail plus a wake snapshot: the
 * biggest main-process cost of a tab switch. A page that nothing has changed since its last picture
 * (no input, navigation, load, title, zoom, find or media playing; same page size) keeps that picture
 * for up to this long, so flipping between tabs you are reading doesn't redo it. Pages can change on
 * their own (timers, animation), so an unchanged-looking picture still expires.
 */
const TAB_PICTURE_MAX_AGE_MS = 60_000;
/** Bumped by anything that may change how a tab's page looks (tabPictureChanged). */
const tabPictureRevision = new WeakMap<BrowserTab, number>();
/** The last picture taken of each tab: what it showed and when. */
const tabPictureTaken = new WeakMap<
  BrowserTab,
  {
    revision: number;
    contents: WebContents;
    url: string;
    width: number;
    height: number;
    at: number;
  }
>();
/** Tabs whose page is playing media right now (always treated as changed). */
const tabsPlayingMedia = new WeakSet<BrowserTab>();
/** Preconnect cooldown key for the private session (its partition name is ''). */
const PRIVATE_PRECONNECT_KEY = "(private)";
const FAVICON_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);
const faviconFetches = new Map<string, Promise<string | null>>();

function configuredStartPage(
  engine: SearchEngineId = selectedSearchEngine,
): string {
  const page = getBrowserNewTabPage();
  if (page === "search") return getSearchHomepage(engine);
  return page === "bonjourr" ? START_PAGE : SURFFISH_QUICK_LINKS_URL;
}

function isLiveWindow(
  w: BrowserWindowState | undefined,
): w is BrowserWindowState {
  return Boolean(w && windowStates.includes(w) && !w.window.isDestroyed());
}

function windowStateFor(
  window: BaseWindow | null | undefined,
): BrowserWindowState | undefined {
  return window
    ? windowStates.find((w) => w.window === window && !w.window.isDestroyed())
    : undefined;
}

/** The window an implicit call is for: the IPC sender's, else the focused / last focused one. */
function currentWindowState(): BrowserWindowState | undefined {
  const normal = windowStates.filter((w) => !w.mini);
  return (
    windowStateFor(currentBrowserWindow()) ??
    (normal.length === 1 ? normal[0] : undefined)
  );
}

/** Every tab in every window. */
function allTabs(): BrowserTab[] {
  return windowStates.flatMap((w) => w.tabs);
}

function findTab(id: string | null | undefined): BrowserTab | undefined {
  if (!id) return undefined;
  for (const w of windowStates) {
    const tab = w.tabs.find((candidate) => candidate.id === id);
    if (tab) return tab;
  }
  return undefined;
}

function tabForContents(contents: WebContents): BrowserTab | undefined {
  for (const w of windowStates) {
    const tab = w.tabs.find(
      (candidate) => candidate.view?.webContents === contents,
    );
    if (tab) return tab;
  }
  return undefined;
}

function activeTabOf(
  w: BrowserWindowState | undefined,
): BrowserTab | undefined {
  return w ? w.tabs.find((tab) => tab.id === w.activeTabId) : undefined;
}

function isActiveTab(tab: BrowserTab): boolean {
  return tab.win.activeTabId === tab.id;
}

/** The window's tabs in one Space (the active one by default), in sidebar list order. */
function spaceTabsOf(
  w: BrowserWindowState | undefined,
  spaceId = w?.activeSpaceId,
): BrowserTab[] {
  return w ? w.tabs.filter((tab) => tab.spaceId === spaceId) : [];
}

/** The session partition a tab's page runs in: private, its Space's own, or the profile one. */
function partitionForTab(tab: BrowserTab): string {
  return tab.isPrivate ? "" : partitionForSpaceId(tab.spaceId);
}

function pageSessionForTab(tab: BrowserTab): Electron.Session {
  return tab.isPrivate
    ? getPrivateSession()
    : getPageSession(partitionForTab(tab));
}

/** After `index` was taken out of `tabs`: the tab now there (or the last before it) in the same Space. */
function neighbourInSpace(
  tabs: readonly BrowserTab[],
  index: number,
  spaceId: string,
): BrowserTab | undefined {
  for (let at = index; at < tabs.length; at += 1)
    if (tabs[at]!.spaceId === spaceId) return tabs[at];
  for (let at = Math.min(index, tabs.length) - 1; at >= 0; at -= 1)
    if (tabs[at]!.spaceId === spaceId) return tabs[at];
  return undefined;
}

/** The split view `tab` is a pane of, if any. */
function splitOf(tab: BrowserTab | undefined): SplitGroup | undefined {
  return tab ? splitGroupOf(tab.win.splits, tab.id) : undefined;
}

/** Tabs whose pages are on screen: the active tab, or every pane of its split. */
function onScreenTabIds(w: BrowserWindowState | undefined): string[] {
  const active = activeTabOf(w);
  if (!active) return [];
  return splitOf(active)?.tabIds.slice() ?? [active.id];
}

/**
 * On screen = the active tab or another pane of its split (never slept, throttled or archived). Every
 * tab in a mini window counts: a collection's hidden tabs keep playing and are never slept or archived,
 * like a tucked mini window's tab.
 */
function isTabOnScreen(tab: BrowserTab): boolean {
  return tabIsOnScreen({
    mini: tab.win.mini,
    windowOffScreen: screenOffWindows.has(tab.win.window),
    active: isActiveTab(tab),
    inActiveSplit: Boolean(
      splitOf(activeTabOf(tab.win))?.tabIds.includes(tab.id),
    ),
  });
}

/** Tabs of `w` that would be on screen if its window were visible (active tab and its split panes). */
function windowScreenTabs(w: BrowserWindowState): BrowserTab[] {
  return onScreenTabIds(w)
    .map((id) => findTab(id))
    .filter((tab): tab is BrowserTab => Boolean(tab && tab.win === w));
}

/**
 * A window was minimized/hidden or brought back: its active tab and split panes leave or return
 * to the screen. Leaving starts their sleep clocks (so a minimized window still frees memory);
 * returning cancels them and wakes anything that slept under its snapshot or saved history.
 */
function syncWindowScreenState(
  w: BrowserWindowState,
  offScreen: boolean,
): void {
  if (!isLiveWindow(w)) return;
  if (offScreen) {
    for (const tab of windowScreenTabs(w)) {
      if (tab.inactiveSince === null) markTabInactive(tab);
      else scheduleTabSleep(tab);
    }
    return;
  }
  const shown = windowScreenTabs(w);
  const active = activeTabOf(w);
  const wakeUrl =
    active && shown.length === 1 && shown[0] === active && !active.view
      ? active.pendingUrl || active.lastUrl
      : null;
  for (const tab of shown) {
    cancelSleepTimer(tab);
    tab.inactiveSince = null;
    tab.pauseAutoplayUntilVisited = false;
    // Only the active tab waking from sleep under its picture keeps a snapshot.
    if (tab !== active || wakeUrl === null) dropWakeSnapshot(tab.id);
    ensureTabLoaded(tab);
    const contents = tab.view?.webContents;
    if (contents && !contents.isDestroyed())
      contents.send(BACKGROUND_YOUTUBE_AUTOPLAY_ALLOW_CHANNEL);
  }
  applyTabBounds(w);
  if (
    wakeUrl &&
    active?.view &&
    !active.view.webContents.getURL() &&
    !active.pdfEditor &&
    !readerViewFor(active.view.webContents)
  ) {
    presentWakeSnapshot(
      w.window,
      active.id,
      active.view.webContents,
      onScreenPageBoundsOf(active),
      wakeUrl,
      active.isPrivate ? null : partitionForTab(active),
    );
  } else if (wakeUrl && active) {
    dropWakeSnapshot(active.id);
  }
  publishState(w);
}

/** Where a tab's page is drawn (window coordinates): its pane in a split on screen, else the page area. */
/**
 * Where `tab`'s page card is on screen right now: pageBoundsOf plus the hover panel's push
 * (pageSlideX). Anything drawn in place of the live page (the wake snapshot) uses this, or it sits
 * at the unpushed spot under the pushed panel, which has no ground of its own (it is the frame).
 */
function onScreenPageBoundsOf(tab: BrowserTab): BrowserBounds {
  return pushedPageRect(
    pageBoundsOf(tab),
    tab.win.pageSlideX ?? 0,
    getBrowserSidebarPushStyle(),
    tab.win.pageSlideHold ?? null,
  );
}

function pageBoundsOf(tab: BrowserTab): BrowserBounds {
  const w = tab.win;
  const split = splitOf(activeTabOf(w));
  const index = split ? split.tabIds.indexOf(tab.id) : -1;
  if (
    !split ||
    index < 0 ||
    w.browserBounds.width <= 0 ||
    w.browserBounds.height <= 0
  )
    return { ...w.browserBounds };
  return (
    splitPaneRects(w.browserBounds, split.sizes).panes[index] ?? {
      ...w.browserBounds,
    }
  );
}

/** No argument: the current window's active tab. With an id: that tab, in whichever window it is. */
function getTab(id?: string | null): BrowserTab | undefined {
  return id === undefined ? activeTabOf(currentWindowState()) : findTab(id);
}

function currentUrl(tab: BrowserTab): string {
  if (tab.pdfEditor) return tab.pdfEditor.sourceUrl;
  return (
    tab.view?.webContents.getURL() ||
    tab.lastUrl ||
    tab.pendingUrl ||
    configuredStartPage()
  );
}

function isExtensionPage(tab: BrowserTab, url: string): boolean {
  return (
    tab.extensionPageOrigin !== null &&
    isBrambleExtensionUrl(url, tab.extensionPageOrigin)
  );
}
export function shouldPauseBackgroundYouTubeAutoplay(
  contents: WebContents,
): boolean {
  if (contents.isDestroyed()) return false;
  const tab = tabForContents(contents);
  return Boolean(tab?.pauseAutoplayUntilVisited && !isTabOnScreen(tab));
}
/**
 * The page's own title: live from its view, else the one kept from before it slept (or from the
 * last run) while it is still for the same URL; "" when there is none.
 */
function liveOrSavedTitle(tab: BrowserTab): string {
  const contents = tab.view?.webContents;
  const live =
    contents && !contents.isDestroyed() ? contents.getTitle().trim() : "";
  if (live) return live;
  const saved = tab.savedTitle;
  return saved && saved.url === currentUrl(tab) ? saved.title : "";
}

/** What the session keeps as a tab's title ("" for none, Surffish's own pages, PDF editor). */
function sessionTitle(tab: BrowserTab): string {
  if (tab.pdfEditor || isSettingsTab(tab)) return "";
  const url = currentUrl(tab);
  if (url === SURFFISH_QUICK_LINKS_URL) return "";
  const title = liveOrSavedTitle(tab);
  // A page with no <title> reports its URL; that is no better than the hostname fallback.
  return title && title !== url ? title.slice(0, MAX_SAVED_TAB_TITLE) : "";
}

function pageTitle(tab: BrowserTab): string {
  if (tab.pdfEditor)
    return pdfEditorTabTitle(tab.pdfEditor.name, tab.pdfEditor.dirty);
  if (currentUrl(tab) === SURFFISH_QUICK_LINKS_URL) return "New Tab";
  if (isSettingsTab(tab)) return SETTINGS_TAB_TITLE;
  const title = liveOrSavedTitle(tab);
  if (title) return title;
  try {
    return new URL(currentUrl(tab)).hostname || "New tab";
  } catch {
    return "New tab";
  }
}

function getState(w = currentWindowState()): BrowserState {
  const tab = activeTabOf(w);
  const contents = tab?.view?.webContents;
  return {
    url: tab ? currentUrl(tab) : configuredStartPage(),
    title: tab ? pageTitle(tab) : "New tab",
    loading: contents?.isLoading() ?? false,
    // Back from the editor returns to the viewer.
    // A restored tab that hasn't loaded yet answers from the list it will wake with.
    canGoBack: tab?.pdfEditor
      ? true
      : (contents?.navigationHistory.canGoBack() ??
        (tab?.restoreHistory ? tab.restoreHistory.index > 0 : false)),
    canGoForward: tab?.pdfEditor
      ? false
      : (contents?.navigationHistory.canGoForward() ??
        (tab?.restoreHistory
          ? tab.restoreHistory.index < tab.restoreHistory.entries.length - 1
          : false)),
    error: tab?.error ?? null,
    private: tab?.isPrivate ?? w?.isPrivate ?? false,
    zoomFactor:
      contents && !contents.isDestroyed() ? contents.getZoomFactor() : 1,
    pdf: tab?.pdfEditor ? "editor" : tab?.showingPdf ? "viewer" : null,
    reader: tab?.pdfEditor ? null : readerStateFor(contents),
    interstitial: getTabInterstitial(contents),
    loadError: tab
      ? tabLoadError(
          tab,
          tab.error,
          currentUrl(tab),
          contents && !contents.isDestroyed() ? contents : undefined,
        )
      : null,
    security:
      tab && !tab.pdfEditor && !tab.error ? pageSecurityFor(contents) : null,
    activeTabSince: w ? activeTabSinceFor(w.window) : 0,
    ...(tabPlayedMedia(contents) ? { media: true } : {}),
    settings: tab && isSettingsTab(tab) ? settingsTabState(tab) : null,
  };
}

function getTabSummaries(w = currentWindowState()): BrowserTabSummary[] {
  if (!w) return [];
  const membersOf = new Map<string, string[]>();
  for (const tab of w.tabs)
    if (tab.groupId)
      membersOf.set(tab.groupId, [
        ...(membersOf.get(tab.groupId) ?? []),
        tab.id,
      ]);
  return spaceTabsOf(w).map((tab) => {
    const split = splitInfoFor(w.splits, tab.id);
    const group = tab.groupId
      ? tabGroupInfoFor(
          w.groups.find((candidate) => candidate.id === tab.groupId),
          membersOf.get(tab.groupId) ?? [],
          tab.id,
        )
      : undefined;
    return {
      id: tab.id,
      url: currentUrl(tab),
      title: pageTitle(tab),
      faviconUrl: tab.faviconUrl,
      loading: tab.view?.webContents.isLoading() ?? false,
      active: tab.id === w.activeTabId,
      pinned: tab.pinned,
      sleeping: isBrowserTabSleeping(tab.view !== null, currentUrl(tab)),
      ...(tab.view && frozenTabs.has(tab.view.webContents)
        ? { frozen: true }
        : {}),
      ...(tab.view === null && tab.sleep ? { sleep: tab.sleep } : {}),
      private: tab.isPrivate,
      ...tabAudioSummary(tab),
      muted: Boolean(
        tab.view &&
        !tab.view.webContents.isDestroyed() &&
        tab.view.webContents.isAudioMuted(),
      ),
      ...(tab.volume !== 1 ? { volume: tab.volume } : {}),
      crashed: isTabCrashed(tab.view?.webContents),
      ...(split ? { split } : {}),
      ...(group ? { group } : {}),
    };
  });
}

function persistPageFavicon(pageUrl: string, faviconUrl: string | null): void {
  if (!faviconUrl) return;
  const safeFaviconUrl = normalizeFaviconUrl(faviconUrl);
  const origin = normalizeHttpOrigin(pageUrl);
  if (!safeFaviconUrl || !origin) return;
  updateLatestVisitFavicon(pageUrl, safeFaviconUrl);

  recordBookmarkFavicon(pageUrl, safeFaviconUrl);
  notifyHistoryChanged();
}

async function readBoundedFaviconBody(
  response: Response,
): Promise<Buffer | null> {
  const body = response.body;
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_CACHED_FAVICON_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return total > 0 ? Buffer.concat(chunks, total) : null;
  } catch {
    return null;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* the stream may already be cancelled */
    }
  }
}

function cachePageFavicon(
  pageUrl: string,
  faviconUrl: string,
): Promise<string | null> {
  const origin = normalizeHttpOrigin(pageUrl);
  if (!origin) return Promise.resolve(null);
  const inlineIcon = normalizeCachedFaviconDataUrl(faviconUrl);
  if (inlineIcon) {
    const previous = getCachedBrowserSiteFavicon(origin);
    const saved = saveBrowserSiteFavicon(origin, inlineIcon);
    if (saved && previous !== saved)
      sendToMainWindowRenderers("browser:site-icon:changed", {
        origin,
        faviconUrl: saved,
      });
    return Promise.resolve(saved);
  }
  const safeIconUrl = normalizeFaviconUrl(faviconUrl);
  if (!safeIconUrl) return Promise.resolve(null);
  const key = `${origin}\n${safeIconUrl}`;
  const inFlight = faviconFetches.get(key);
  if (inFlight) return inFlight;

  const request = (async (): Promise<string | null> => {
    try {
      const response = await getBrowserSession().fetch(safeIconUrl, {
        redirect: "follow",
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) return null;
      const finalUrl = normalizeFaviconUrl(response.url || safeIconUrl);
      if (!finalUrl) return null;
      const declaredSize = Number(response.headers.get("content-length"));
      if (
        Number.isFinite(declaredSize) &&
        declaredSize > MAX_CACHED_FAVICON_BYTES
      )
        return null;
      const mimeFromHeader =
        response.headers
          .get("content-type")
          ?.split(";", 1)[0]
          ?.trim()
          .toLowerCase() ?? "";
      const mime = FAVICON_MIME_TYPES.has(mimeFromHeader)
        ? mimeFromHeader
        : mimeFromHeader === "application/octet-stream" &&
            new URL(finalUrl).pathname.toLowerCase().endsWith(".ico")
          ? "image/x-icon"
          : null;
      if (!mime) return null;
      const bytes = await readBoundedFaviconBody(response);
      if (!bytes) return null;
      const dataUrl = normalizeCachedFaviconDataUrl(
        `data:${mime};base64,${bytes.toString("base64")}`,
      );
      if (!dataUrl) return null;
      const previous = getCachedBrowserSiteFavicon(origin);
      const saved = saveBrowserSiteFavicon(origin, dataUrl);
      if (saved && previous !== saved)
        sendToMainWindowRenderers("browser:site-icon:changed", {
          origin,
          faviconUrl: saved,
        });
      return saved;
    } catch {
      return null;
    }
  })();
  faviconFetches.set(key, request);
  void request.finally(() => {
    if (faviconFetches.get(key) === request) faviconFetches.delete(key);
  });
  return request;
}

function refreshTabFavicon(tab: BrowserTab): void {
  const contents = tab.view?.webContents;
  if (!contents || contents.isDestroyed()) return;
  const pageUrl = contents.getURL();
  if (!/^https?:\/\//i.test(pageUrl)) return;
  const revision = ++tab.faviconRevision;
  const script = `(() => {
    const links = Array.from(document.querySelectorAll('link[rel~="icon"], link[rel~="apple-touch-icon"]'));
    links.sort((a, b) => (b.sizes?.toString().length ?? 0) - (a.sizes?.toString().length ?? 0));
    return links.find((link) => link.href)?.href ?? null;
  })()`;
  void contents
    .executeJavaScript(script, true)
    .then((value: unknown) => {
      if (
        tab.view?.webContents !== contents ||
        tab.faviconRevision !== revision ||
        contents.getURL() !== pageUrl
      )
        return;
      let faviconUrl = typeof value === "string" ? value : null;
      if (faviconUrl) {
        try {
          const parsed = new URL(faviconUrl);
          const allowedDataImage =
            parsed.protocol === "data:" &&
            parsed.href.startsWith("data:image/") &&
            parsed.href.length <= 500_000;
          const allowedWebImage =
            (parsed.protocol === "http:" || parsed.protocol === "https:") &&
            parsed.username.length === 0 &&
            parsed.password.length === 0 &&
            parsed.href.length <= 4_096;
          if (!allowedDataImage && !allowedWebImage) faviconUrl = null;
        } catch {
          faviconUrl = null;
        }
      }
      if (!faviconUrl) {
        try {
          faviconUrl = `${new URL(pageUrl).origin}/favicon.ico`;
        } catch {
          faviconUrl = null;
        }
      }
      if (!faviconUrl) return;
      showTabFavicon(tab, contents, pageUrl, faviconUrl, revision);
    })
    .catch(() => undefined);
}

/**
 * The page reported `faviconUrl` as its icon: the tab shows it, then its cached data: copy.
 *
 * Pages re-report the same icon on every load, same-document ones included (did-stop-loading after
 * each pushState: a chat app does that per message while it streams). That used to flip the tab's
 * favicon to the icon's http URL and, once the re-fetch landed, back to the data: copy, twice per
 * load; in the menu bar popout every flip rebuilt the strip and reloaded each chip's favicon, so the
 * strip blinked while the page streamed. The icon the tab already shows now stays as it is (no
 * re-fetch either), and a new icon replaces a cached one only once its own copy (or, failing that,
 * its URL) is ready, so the tab never shows a blank in between.
 */
function showTabFavicon(
  tab: BrowserTab,
  contents: WebContents,
  pageUrl: string,
  faviconUrl: string,
  revision: number,
): void {
  if (!tab.isPrivate) persistPageFavicon(pageUrl, faviconUrl);
  if (tab.faviconSource === faviconUrl && tab.faviconUrl) return;
  tab.faviconSource = faviconUrl;
  const showingCopy = tab.faviconUrl?.startsWith("data:") === true;
  if (tab.isPrivate || !showingCopy) {
    if (tab.faviconUrl !== faviconUrl) {
      tab.faviconUrl = faviconUrl;
      publishTabs(tab.win);
    }
    if (tab.isPrivate) return;
  }
  void cachePageFavicon(pageUrl, faviconUrl).then((cachedIcon) => {
    if (
      tab.view?.webContents !== contents ||
      tab.faviconRevision !== revision ||
      contents.getURL() !== pageUrl
    )
      return;
    const next = cachedIcon ?? faviconUrl;
    if (tab.faviconUrl !== next) {
      tab.faviconUrl = next;
      publishTabs(tab.win);
    }
  });
}

let historyChangedTimer: ReturnType<typeof setTimeout> | null = null;
/** Navigations, title and favicon updates arrive in bursts; renderers refetch history once per burst. */
function notifyHistoryChanged(): void {
  if (historyChangedTimer) return;
  historyChangedTimer = setTimeout(() => {
    historyChangedTimer = null;
    sendToMainWindowRenderers("browser:history-changed");
  }, 300);
}

let windowListTimer: ReturnType<typeof setTimeout> | null = null;
let lastWindowListKey = "";
/** Active tab titles feed the Window menu; tell it (debounced) when one changes. */
function noteWindowTitles(): void {
  if (windowListTimer) return;
  windowListTimer = setTimeout(() => {
    windowListTimer = null;
    const key = windowStates
      .map((w) => `${w.isPrivate}:${pageTitleOfWindow(w)}`)
      .join("\n");
    if (key === lastWindowListKey) return;
    lastWindowListKey = key;
    notifyBrowserWindowsChanged();
  }, 250);
}

function publishTabs(w = currentWindowState()): void {
  if (!isLiveWindow(w)) return;
  keepSplitTabsTogether(w);
  keepTabGroupsTogether(w);
  // Sent once per frame at most, as a diff (see tab-broadcast).
  broadcastQueue.mark(w, false);
}

function publishState(w = currentWindowState()): void {
  if (!isLiveWindow(w)) return;
  // Synchronous, so it stays in order with Cmd+Y (the tab broadcast below is coalesced per frame).
  noteActiveTabForHistoryPanel(w.activeTabId, w.window);
  const state = getState(w);
  // Crash / hang / HTTPS notices and in-page load errors are drawn by the content renderer, like the local New Tab page.
  // So is the Settings tab (it has no page view).
  setBrowserPageIsLocalNewTab(
    state.url === SURFFISH_QUICK_LINKS_URL ||
      state.settings != null ||
      state.interstitial !== null ||
      state.loadError?.fullPage === true,
    w.window,
  );
  broadcastQueue.mark(w, true);
  // A glance belongs to the tab it opened over: a tab switch (or the tab closing) closes it.
  noteGlanceWindowState(w.window);
}

/** A load, title or tab change burst becomes one `browser:state` + one `browser:tabs` diff per frame. */
const broadcastQueue = createBroadcastQueue<BrowserWindowState>(
  (w, stateChanged) => {
    if (!isLiveWindow(w)) return;
    // The mini window has no shell surfaces; its header page draws the tab's title/URL/loading.
    if (w.mini) return void noteMiniWindowChanged(w.window);
    if (stateChanged) sendStateToWindowRenderers(w.window, getState(w));
    sendTabsToWindowRenderers(w.window, getTabSummaries(w));
    // Tab counts per Space (switcher tooltips); nothing extra is sent while Spaces are off.
    if (spacesEnabled()) publishSpaces(w);
    noteWindowTitles();
  },
);
setTabResyncHandler((window) => {
  const w = windowStateFor(window);
  if (w) broadcastQueue.mark(w, true);
});

function publishAllWindows(): void {
  for (const w of [...windowStates]) publishState(w);
}

/** Freeze the saved session while the app quits, so windows closing one by one don't drop out of it. */
let sessionFrozen = false;
export function freezeBrowserSession(): void {
  // Read the back/forward lists now: the flush at quit may run after the windows (and their pages) are gone.
  persistOpenTabs(true);
  sessionFrozen = true;
}

/** The last back/forward list read from each live tab, for when its page is gone by the time the write runs. */
const lastSessionHistory = new WeakMap<
  BrowserTab,
  BrowserTab["restoreHistory"]
>();
const tabSleepScroll = new WeakMap<
  BrowserTab,
  { url: string; position: SavedTabScroll }
>();

/**
 * What a tab's back/forward list is for the saved session: the live page's, else the one it went
 * to sleep with (or was restored with and hasn't woken to yet). Validated and capped in
 * shared/tab-history.ts; the editor's view (PDF editor) has no page history worth keeping.
 */
function sessionHistoryOf(tab: BrowserTab): BrowserTab["restoreHistory"] {
  if (tab.pdfEditor || tab.extensionPageOrigin) return null;
  // A sleeping tab, or one still waking through navigationHistory.restore, keeps the list it
  // will restore with until the live page commits it (its fresh view has no history yet).
  if (tab.restoreHistory) return tab.restoreHistory;
  const contents = tab.view?.webContents;
  if (!contents) return lastSessionHistory.get(tab) ?? null;
  if (contents.isDestroyed()) return lastSessionHistory.get(tab) ?? null;
  try {
    const history = {
      entries: contents.navigationHistory.getAllEntries(),
      index: contents.navigationHistory.getActiveIndex(),
    };
    lastSessionHistory.set(tab, history);
    return history;
  } catch {
    return lastSessionHistory.get(tab) ?? null;
  }
}

function persistOpenTabs(captureHistoryNow = false): void {
  if (sessionFrozen) return;
  // Private windows are never saved; private tabs in normal windows are skipped.
  const windows = windowStates.filter(
    (w) => !w.isPrivate && !w.mini && !w.window.isDestroyed(),
  );
  if (windows.length === 0) return;
  // The mini window's tab is saved as the last tab of its home window (or the first window), so a
  // restart never loses it; it comes back as an ordinary tab.
  const miniTabs = windowStates
    .filter((w) => w.mini && !w.window.isDestroyed())
    .flatMap((w) =>
      w.tabs.map((tab) => ({ tab, home: miniTabHomes.get(tab) ?? w.miniHome })),
    );
  // Each at the slot it popped out of (mini-window-tab-drag.ts), so a restart puts it back there.
  const withMiniTabs = (w: BrowserWindowState): BrowserTab[] => {
    const list = w.tabs.slice();
    for (const { tab } of miniTabs.filter(
      ({ home }) => (home && windows.includes(home) ? home : windows[0]) === w,
    )) {
      const beforeId = miniTabOrigins.get(tab)
        ? miniReturnBeforeId(
            miniTabOrigins.get(tab),
            list.map((candidate) => candidate.id),
          )
        : null;
      const before = beforeId
        ? list.find((candidate) => candidate.id === beforeId)
        : undefined;
      // Never between a split's panes: before the split.
      const split = before ? splitOf(before) : undefined;
      const anchor = split
        ? list.findIndex((candidate) => split.tabIds.includes(candidate.id))
        : before
          ? list.indexOf(before)
          : -1;
      list.splice(anchor < 0 ? list.length : anchor, 0, tab);
    }
    return list;
  };
  // Local-file tabs are saved like web tabs (the path may be gone by the next launch; the load
  // then shows the file-not-found error page, as in other browsers).
  const keptTabs: BrowserTab[][] = [];
  const saved = windows.map((w) => {
    // Page-made blob:/data: pages are not restored: the blob dies with the page that made it.
    // Nor is the Settings tab: it is opened again from the gear / ⌘, and costs nothing to rebuild.
    const kept = withMiniTabs(w).filter(
      (tab) =>
        !tab.isPrivate &&
        !isSettingsTab(tab) &&
        !pageMadeUrlKind(currentUrl(tab)),
    );
    const splits = encodeSessionSplits(
      kept.map((tab) => tab.id),
      w.splits,
    );
    const spaces = encodeWindowSpaces(w, kept);
    const groups = encodeSessionTabGroups(
      kept.map((tab) => tab.id),
      (id) => findTab(id)?.groupId ?? null,
      w.groups,
    );
    keptTabs.push(kept);
    return {
      urls: kept.map(currentUrl),
      titles: kept.map(sessionTitle),
      scrolls: kept.map((tab) => {
        const saved = tabSleepScroll.get(tab);
        return saved?.url === currentUrl(tab) ? saved.position : null;
      }),
      // Settings active at quit: the tab used before it comes back as the active one.
      activeIndex: sessionActiveIndex(w, kept),
      pinnedIndexes: kept.flatMap((tab, index) => (tab.pinned ? [index] : [])),
      geometry: windowGeometry(w.window),
      tabIds: kept.map((tab) => tab.id),
      windowKey: String(w.window.id),
      ...(splits.length > 0 ? { splits } : {}),
      ...(spaces ? { spaces } : {}),
      ...(groups.length > 0 ? { groups } : {}),
    };
  });
  const focused = windowStateFor(focusedBrowserWindow());
  // Back/forward lists are read when the coalesced write runs (once per burst), or now at quit.
  const collect = (): BrowserTab["restoreHistory"][][] =>
    keptTabs.map((kept) => kept.map(sessionHistoryOf));
  const captured = captureHistoryNow ? collect() : null;
  saveBrowserWindowsSession(
    saved,
    focused ? Math.max(0, windows.indexOf(focused)) : saved.length - 1,
    captured ? () => captured : collect,
  );
}

/**
 * A history clear (Clear browsing data → History, History → Clear, Forget This Site with history)
 * also takes those pages out of open tabs' back/forward lists, as Chrome does: live pages through
 * navigationHistory (the current entry stays), sleeping/restored tabs in the list they will wake
 * with, then the saved session (browser-session.json + session_tab_history) is rewritten at once
 * so a restart can't bring them back. Private tabs keep theirs (nothing of theirs is on disk).
 */
export function forgetTabNavigationHistory(forget: TabHistoryForget): void {
  for (const tab of allTabs()) {
    if (tab.isPrivate || tab.win.isPrivate) continue;
    if (tab.restoreHistory)
      tab.restoreHistory = forgetTabHistoryEntries(tab.restoreHistory, forget);
    const cached = lastSessionHistory.get(tab);
    if (cached)
      lastSessionHistory.set(tab, forgetTabHistoryEntries(cached, forget));
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed() || tab.pdfEditor) continue;
    try {
      const history = contents.navigationHistory;
      if (forget === "all") {
        history.clear();
      } else {
        const urls = history.getAllEntries().map((entry) => entry.url);
        for (const at of forgottenEntryIndexes(
          urls,
          history.getActiveIndex(),
          forget,
        ))
          history.removeEntryAtIndex(at);
      }
    } catch (error) {
      console.error("Could not clear a tab's back/forward list:", error);
    }
  }
  persistOpenTabs(true);
  forgetSavedTabHistories(forget);
  publishAllWindows();
}

function windowGeometry(window: BaseWindow): SavedWindowState | null {
  if (window.isDestroyed()) return null;
  try {
    return {
      bounds: window.getNormalBounds(),
      maximized: window.isMaximized(),
      fullScreen: window.isFullScreen(),
    };
  } catch {
    return null;
  }
}

function toggleTabBookmark(id: string): void {
  const tab = getTab(id);
  if (!tab) return;
  const url = currentUrl(tab);
  if (!normalizeBookmarkUrl(url)) return;
  if (isUrlBookmarked(url)) removeBookmarksForUrl(url);
  else bookmarkPage(url, pageTitle(tab), tab.faviconUrl, tab.isPrivate);
}

/** Pin or unpin a tab's site in the sidebar strip (never touches bookmarks). */
export function toggleSidebarPinnedSite(id?: string): boolean {
  const tab = id === undefined ? getTab() : getTab(id);
  if (!tab) return false;
  const saved = toggleBrowserPinnedSite({
    url: currentUrl(tab),
    title: pageTitle(tab),
    faviconUrl: tab.isPrivate ? null : tab.faviconUrl,
  });
  if (!saved) return false;
  sendToMainWindowRenderers(
    "browser:preferences-changed",
    getBrowserPreferencesSnapshot(),
  );
  return true;
}

/** Cmd+D / the star: bookmark the page (into Favourites) and open the edit popover for it. */
function bookmarkTabAndEdit(id: string): void {
  const tab = getTab(id);
  if (!tab) return;
  const result = bookmarkPage(
    currentUrl(tab),
    pageTitle(tab),
    tab.faviconUrl,
    tab.isPrivate,
  );
  if (!result) return;
  runInWindow(tab.win.window, () =>
    sendToVisibleToolbarSurface("browser:bookmarks:edit-current", {
      id: result.node.id,
      created: result.created,
    }),
  );
}

/** Cmd+Shift+D: every regular (non-private) web tab into a new top-level folder. */
export function bookmarkAllBrowserTabs(
  w = currentWindowState(),
): { folderId: string; title: string; added: number } | null {
  if (!w) return null;
  const browserBounds = w.browserBounds;
  const pages = tabsInSidebarOrder(w)
    .filter((tab) => !tab.isPrivate && normalizeBookmarkUrl(currentUrl(tab)))
    .map((tab) => ({ url: currentUrl(tab), title: pageTitle(tab) }));
  const stamp = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
  const result = bookmarkPagesInNewFolder(pages, `Tabs · ${stamp}`);
  if (!result) {
    flashLinkStatus("No tabs to bookmark", browserBounds, undefined, w.window);
    return null;
  }
  flashLinkStatus(
    `Bookmarked ${result.added} tab${result.added === 1 ? "" : "s"} in “${result.folder.title}”`,
    browserBounds,
    2400,
    w.window,
  );
  return {
    folderId: result.folder.id,
    title: result.folder.title,
    added: result.added,
  };
}

/** The page a tab shows (the active tab without an id), for features that save it (Reading List). */
export function getBrowserTabPageInfo(id?: string | null): {
  id: string;
  url: string;
  title: string;
  faviconUrl: string | null;
  private: boolean;
} | null {
  const tab = getTab(id);
  if (!tab) return null;
  return {
    id: tab.id,
    url: currentUrl(tab),
    title: pageTitle(tab),
    faviconUrl: tab.faviconUrl,
    private: tab.isPrivate,
  };
}

function applyTabBounds(w: BrowserWindowState): void {
  // A pushed page card gives up its left side to the hover panel: its right edge stays put.
  const browserBounds = pushedPageRect(
    w.browserBounds,
    w.pageSlideX ?? 0,
    getBrowserSidebarPushStyle(),
    w.pageSlideHold ?? null,
  );
  const pageAreaShown = browserBounds.width > 0 && browserBounds.height > 0;
  // A split on screen: every pane is visible, each in its own rect (split-view.ts does the math).
  const split = splitOf(activeTabOf(w));
  const layout =
    split && pageAreaShown ? splitPaneRects(browserBounds, split.sizes) : null;
  // Inside the browser frame (toolbar strip + sidebar, browser-shell.ts) the page is a rounded card
  // (native View.setBorderRadius: real rounded corners, the frame's material shows through the
  // cut-outs); a split keeps its own surface and square panes.
  const framed = pageAreaShown && !layout && (w.pageFrameLeft ?? null) !== null;
  for (const tab of w.tabs) {
    if (!tab.view) continue;
    const pane = split ? split.tabIds.indexOf(tab.id) : -1;
    const visible = tab.id === w.activeTabId || pane >= 0;
    const bounds =
      layout && pane >= 0
        ? (layout.panes[pane] ?? browserBounds)
        : browserBounds;
    // Reader view stands in for the page while it is open; the page stays loaded off screen.
    const reader = readerViewFor(tab.view.webContents);
    const freezing = pendingTabFreezes.has(tab.view.webContents);
    // Only the page on screen stays in the window. A zero-size view still counts as visible on
    // macOS, so background tabs used to keep running rAF/timers at full speed and kept the GPU
    // process waking up; detached + hidden, Chromium throttles them like Chrome's background tabs.
    // Size first, then attach, and leave off-screen views at the size they last had instead of
    // 0x0 (they're detached, which is what throttles them): attaching a 0x0 view and resizing it a
    // moment later showed a frame of stale/empty page on every tab switch (page-view-bounds.ts).
    const target = pageViewBounds(visible && pageAreaShown, bounds);
    const radius = visible && framed ? PAGE_FRAME_RADIUS : 0;
    // Round before moving the page so its first frame at the new edge is never square.
    applyPageViewFrame(tab.view, target, radius);
    if (reader) applyPageViewFrame(reader, target, radius);
    if (!w.window.isDestroyed()) {
      setPageViewOnScreen(
        w.window,
        tab.view,
        visible && pageAreaShown && !reader && !freezing,
      );
      if (
        visible &&
        pageAreaShown &&
        !reader &&
        !freezing &&
        !screenOffWindows.has(w.window)
      )
        frozenTabs.delete(tab.view.webContents);
      if (reader)
        setPageViewOnScreen(w.window, reader, visible && pageAreaShown);
    }
  }
  if (!w.window.isDestroyed()) {
    updateSplitSurface(
      w.window,
      split && layout
        ? {
            bounds: { ...browserBounds },
            layout,
            focusedIndex: split.tabIds.indexOf(w.activeTabId ?? ""),
          }
        : null,
    );
  }
}

function cancelSleepTimer(tab: BrowserTab): void {
  if (tab.sleepTimer) clearTimeout(tab.sleepTimer);
  tab.sleepTimer = null;
}

const pendingTabFreezes = new WeakSet<WebContents>();
const frozenTabs = new WeakMap<WebContents, number>();

function readPageBeforeSleep(
  contents: WebContents,
  code: string,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    contents.executeJavaScript(code, false).catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 300);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Freeze only detached pages; activation waits to attach until the CDP command settles. */
async function freezeIdleTab(tab: BrowserTab, minutes: number): Promise<void> {
  const view = tab.view;
  const contents = view?.webContents;
  if (!view || !contents || contents.isDestroyed() || isTabOnScreen(tab))
    return;
  const reason: BrowserTabSleep = { reason: "idle", minutes };
  if (
    frozenTabs.has(contents) ||
    (tab.inactiveSince !== null &&
      Date.now() - tab.inactiveSince >= minutes * 60_000 + TAB_FREEZE_GRACE_MS)
  ) {
    await hibernateTab(tab, reason);
    return;
  }
  const inactiveSince = tab.inactiveSince;
  const url = currentUrl(tab);
  const eligible = (): boolean =>
    tab.view === view &&
    !contents.isDestroyed() &&
    tab.inactiveSince === inactiveSince &&
    currentUrl(tab) === url &&
    tabSleepMinutes > 0 &&
    !isTabOnScreen(tab) &&
    !tab.win.window.isDestroyed() &&
    !tab.win.window.contentView.children.includes(view) &&
    !contents.isLoadingMainFrame() &&
    !contents.isDevToolsOpened() &&
    !contents.debugger.isAttached() &&
    !tabHoldsMediaSession(contents) &&
    !isPageHeldForCapture(contents) &&
    !readerViewFor(contents);
  if (pendingTabFreezes.has(contents)) return;
  if (!eligible() || !/^https?:\/\//i.test(url)) {
    if (contents.isDevToolsOpened() || contents.debugger.isAttached())
      retryIdleSleep(tab, minutes);
    else await hibernateTab(tab, reason);
    return;
  }
  const probe = await readPageBeforeSleep(
    contents,
    `${UNSAVED_FORM_PROBE} ? null : ({ x: window.scrollX, y: window.scrollY })`,
  );
  if (!eligible()) {
    if (
      tab.view === view &&
      tab.inactiveSince === inactiveSince &&
      !isTabOnScreen(tab) &&
      tabSleepMinutes > 0 &&
      !tab.sleepTimer
    )
      retryIdleSleep(tab, minutes);
    return;
  }
  const position = normalizeTabScroll(probe);
  if (!position) {
    // Keep editing tabs live and check again later.
    retryIdleSleep(tab, minutes);
    return;
  }
  const debuggerApi = contents.debugger;
  let attached = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  pendingTabFreezes.add(contents);
  try {
    debuggerApi.attach("1.3");
    attached = true;
    await Promise.race([
      debuggerApi.sendCommand("Page.enable").then(async () => {
        if (tab.view !== view || isTabOnScreen(tab) || tabSleepMinutes === 0)
          return false;
        await debuggerApi.sendCommand("Page.setWebLifecycleState", {
          state: "frozen",
        });
        return true;
      }),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error("Freeze timed out")), 500);
      }),
    ]).then((frozen) => {
      if (!frozen) return;
      frozenTabs.set(contents, Date.now());
      tabSleepScroll.set(tab, { url, position });
    });
  } catch {
    // A DevTools attach can interrupt the command. Leave the page live and retry later.
  } finally {
    clearTimeout(deadline);
    if (attached && !contents.isDestroyed() && debuggerApi.isAttached()) {
      try {
        debuggerApi.detach();
      } catch {
        // DevTools may have detached it while the command was in flight.
      }
    }
    pendingTabFreezes.delete(contents);
  }
  if (tab.view !== view || contents.isDestroyed()) return;
  if (isTabOnScreen(tab)) {
    applyTabBounds(tab.win);
    if (isActiveTab(tab) && view.getVisible() && tab.win.window.isFocused())
      contents.focus();
  } else if (tabSleepMinutes > 0 && !tab.sleepTimer) {
    retryIdleSleep(
      tab,
      minutes,
      frozenTabs.has(contents) ? TAB_FREEZE_GRACE_MS : 60_000,
    );
  }
  publishTabs(tab.win);
}

function retryIdleSleep(
  tab: BrowserTab,
  minutes: number,
  delay = 60_000,
): void {
  tab.sleepTimer = setTimeout(() => {
    tab.sleepTimer = null;
    void freezeIdleTab(tab, minutes);
  }, delay);
}

/**
 * `keepPausedMedia`: timed sleep leaves a paused media session (Now Playing / media keys) alone;
 * Hibernate Tab doesn't. `reason` is shown on the sidebar moon (shared/tab-sleep.ts).
 */
function hibernateTab(
  tab: BrowserTab,
  reason: BrowserTabSleep,
  keepPausedMedia = true,
): Promise<boolean> {
  if (
    isTabOnScreen(tab) ||
    !tab.view ||
    tab.pdfEditor ||
    tab.extensionPageOrigin
  )
    return Promise.resolve(false);
  // A blob: page can't be loaded again from main (it only resolves for the page that made it), so it stays awake.
  if (pageMadeUrlKind(currentUrl(tab)) === "blob")
    return Promise.resolve(false);
  const contents = tab.view.webContents;
  if (
    pendingTabFreezes.has(contents) ||
    isPageHeldForCapture(contents) ||
    (reason.reason !== "manual" &&
      !contents.isDestroyed() &&
      (contents.isDevToolsOpened() || contents.debugger.isAttached()))
  )
    return Promise.resolve(false);
  if (
    !contents.isDestroyed() &&
    (contents.isCurrentlyAudible() ||
      (keepPausedMedia && tabHoldsMediaSession(contents)))
  ) {
    cancelSleepTimer(tab);
    tab.sleepTimer = setTimeout(
      () => hibernateTab(tab, reason),
      contents.isCurrentlyAudible() ? 60_000 : tabMediaHoldRecheckMs(contents),
    );
    return Promise.resolve(false);
  }
  if (frozenTabs.has(contents)) {
    finishHibernateTab(tab, contents, reason);
    return Promise.resolve(true);
  }
  const url = currentUrl(tab);
  // A hung or already-gone renderer must not hold up hibernation indefinitely.
  const inactiveSince = tab.inactiveSince;
  const automatic = reason.reason === "idle" || reason.reason === "memory";
  const scrollProbe = "({ x: window.scrollX, y: window.scrollY })";
  return (
    contents.isDestroyed()
      ? Promise.resolve(null)
      : readPageBeforeSleep(
          contents,
          automatic
            ? `${UNSAVED_FORM_PROBE} ? null : ${scrollProbe}`
            : scrollProbe,
        )
  ).then((value: unknown) => {
    if (
      tab.view?.webContents !== contents ||
      isTabOnScreen(tab) ||
      currentUrl(tab) !== url ||
      tab.inactiveSince !== inactiveSince ||
      isPageHeldForCapture(contents) ||
      (reason.reason === "memory" && tab.pinned) ||
      (reason.reason === "idle" && tabSleepMinutes === 0)
    )
      return false;
    // Recheck media after the asynchronous probe.
    if (
      !contents.isDestroyed() &&
      (contents.isCurrentlyAudible() ||
        (keepPausedMedia && tabHoldsMediaSession(contents)))
    ) {
      void hibernateTab(tab, reason, keepPausedMedia);
      return false;
    }
    const position = normalizeTabScroll(value);
    if (!position && !contents.isDestroyed() && automatic) {
      if (reason.reason === "idle" && !tab.sleepTimer)
        retryIdleSleep(tab, reason.minutes ?? tabSleepMinutes);
      return false;
    }
    if (position) tabSleepScroll.set(tab, { url, position });
    else tabSleepScroll.delete(tab);
    finishHibernateTab(tab, contents, reason);
    return true;
  });
}

function finishHibernateTab(
  tab: BrowserTab,
  contents: WebContents,
  reason: BrowserTabSleep,
): void {
  tab.lastUrl = currentUrl(tab);
  tab.pendingUrl = tab.lastUrl;
  const history = sleepHistoryOf(contents, tab.lastUrl);
  disposeTabView(tab);
  tab.sleep = reason;
  // Waking restores the back/forward list with Chromium's page state (scroll position, form
  // values) as a history load that prefers the HTTP cache, instead of a fresh loadURL at the top.
  tab.restoreHistory = history;
  // One copy only while the view is gone: restoreHistory is all a sleeping tab needs.
  if (history) lastSessionHistory.delete(tab);
  persistOpenTabs();
  publishState(tab.win);
}

/** The tab's back/forward list to wake it with (null when it can't come back to `url` that way). */
function sleepHistoryOf(
  contents: Electron.WebContents,
  url: string,
): BrowserTab["restoreHistory"] {
  try {
    if (contents.isDestroyed()) return null;
    return restorableSleepHistory(
      contents.navigationHistory.getAllEntries(),
      contents.navigationHistory.getActiveIndex(),
      url,
    );
  } catch {
    return null;
  }
}

function scheduleTabSleep(tab: BrowserTab, staggerMs = 0): void {
  cancelSleepTimer(tab);
  // An editor tab holds unsaved edits in memory, so it never sleeps.
  if (
    !timedSleepApplies({
      minutes: tabSleepMinutes,
      hasView: Boolean(tab.view),
      extensionPage: Boolean(tab.extensionPageOrigin),
      pdfEditor: Boolean(tab.pdfEditor),
      onScreen: isTabOnScreen(tab),
      inactiveSince: tab.inactiveSince,
    }) ||
    tab.inactiveSince === null
  )
    return;
  let onBattery = false;
  try {
    onBattery = powerMonitor.isOnBatteryPower();
  } catch {
    // Battery status is not available on every platform.
  }
  const minutes = effectiveSleepMinutes(tabSleepMinutes, onBattery);
  const delay =
    timedSleepDelayMs(minutes, tab.inactiveSince, Date.now()) + staggerMs;
  const frozenAt = tab.view && frozenTabs.get(tab.view.webContents);
  tab.sleepTimer = setTimeout(
    () => {
      tab.sleepTimer = null;
      void freezeIdleTab(tab, minutes);
    },
    frozenAt
      ? Math.max(0, frozenAt + TAB_FREEZE_GRACE_MS - Date.now()) + staggerMs
      : delay,
  );
}

/** Re-arm background tabs after a power change without firing all overdue timers at once. */
export function rescheduleBrowserTabSleep(): void {
  let index = 0;
  for (const tab of allTabs()) {
    if (isTabOnScreen(tab)) continue;
    scheduleTabSleep(tab, resumeStaggerMs(index++));
  }
}

function markTabInactive(tab: BrowserTab): void {
  tab.inactiveSince = Date.now();
  scheduleTabSleep(tab);
}

/** Where a background tab from window `w` opens: right after its active tab (shared/tab-insertion.ts). */
function backgroundInsertAt(
  w: BrowserWindowState | undefined,
): number | undefined {
  const target = tabTargetWindow(w);
  return backgroundTabInsertIndex(
    target?.tabs ?? [],
    target?.activeTabId ?? null,
  );
}

function openBackgroundTab(
  url: string,
  isPrivate = false,
  w = currentWindowState(),
): void {
  const id = createTab(
    url,
    selectedSearchEngine,
    false,
    false,
    true,
    false,
    undefined,
    // After the active tab, so related background opens stay adjacent to it.
    backgroundInsertAt(w),
    isPrivate,
    false,
    w,
  );
  if (id) persistOpenTabs();
}

/** Close a page-made PDF's original view kept behind the editor (tab or window closed). */
function disposeStashedPdfSource(tab: BrowserTab): void {
  const stash = tab.pdfEditor?.sourceView;
  if (!stash || !tab.pdfEditor) return;
  tab.pdfEditor.sourceView = null;
  detachNetworkInspector(stash.webContents);
  if (!tab.win.window.isDestroyed())
    setPageViewOnScreen(tab.win.window, stash, false);
  if (!stash.webContents.isDestroyed()) stash.webContents.close();
}

function disposeTabView(tab: BrowserTab): void {
  cancelTabPrewake(tab.id);
  disposeStashedPdfSource(tab);
  cancelSleepTimer(tab);
  // A view replaced or dropped for another load never comes back through an older history.
  tab.restoreHistory = null;
  const view = tab.view;
  if (!view) return;
  // Clear the reference first so its destroyed event cannot remove the logical tab.
  tab.view = null;
  detachNetworkInspector(view.webContents);
  if (!tab.win.window.isDestroyed())
    setPageViewOnScreen(tab.win.window, view, false);
  if (!view.webContents.isDestroyed()) view.webContents.close();
  applyTabBounds(tab.win);
}

function ensureTabLoaded(tab: BrowserTab): void {
  if (tab.view || !isLiveWindow(tab.win)) return;
  const target = tab.pendingUrl || tab.lastUrl || configuredStartPage();
  // Drawn by the window's content renderer: never a page view (so never a web page's process).
  if (target === SURFFISH_QUICK_LINKS_URL || target === SURFFISH_SETTINGS_URL) {
    tab.pendingUrl = "";
    return;
  }
  const warmed = takeTabPrewake(
    tab.id,
    tab.win.window,
    target,
    pageSessionForTab(tab),
    tab.restoreHistory,
  );
  const hasSavedPageState = Boolean(
    tab.restoreHistory?.entries[tab.restoreHistory.index]?.pageState,
  );
  if (warmed && adoptPrerenderedView(tab, warmed, true)) {
    const scroll = tabSleepScroll.get(tab);
    if (scroll?.url === target && !hasSavedPageState)
      void warmed.webContents
        .executeJavaScript(
          `window.scrollTo(${scroll.position.x}, ${scroll.position.y})`,
          false,
        )
        .catch(() => {});
    tabSleepScroll.delete(tab);
    return;
  }
  tab.pendingUrl = target;
  const view = createTabView(tab);
  if (!view) return;
  tab.sleep = null;
  tab.pendingUrl = "";
  if (isActiveTab(tab)) tab.inactiveSince = null;
  applyTabBounds(tab.win);
  const contents = view.webContents;
  // Private pages wait for their session's proxy/ad-block setup so nothing ever goes out direct.
  const ready =
    !tab.pdfEditor &&
    (tab.isPrivate || partitionForTab(tab) !== BROWSER_SESSION_PARTITION)
      ? whenPageSessionReady(
          tab.isPrivate ? PRIVATE_PARTITION : partitionForTab(tab),
        )
      : Promise.resolve();
  const restore = tab.restoreHistory;
  const scroll = tabSleepScroll.get(tab);
  let useScrollFallback = !restore?.entries[restore.index]?.pageState;
  if (scroll?.url === target) {
    let interacted = false;
    const onInput = (): void => {
      interacted = true;
    };
    contents.on("before-input-event", onInput);
    contents.on("before-mouse-event", onInput);
    contents.once("did-finish-load", () => {
      contents.off("before-input-event", onInput);
      contents.off("before-mouse-event", onInput);
      if (
        useScrollFallback &&
        !interacted &&
        tab.view?.webContents === contents &&
        contents.getURL() === target
      )
        void contents
          .executeJavaScript(
            `window.scrollTo(${scroll.position.x}, ${scroll.position.y})`,
            false,
          )
          .catch(() => {});
      tabSleepScroll.delete(tab);
    });
  }
  const clearPendingRestore = (): void => {
    if (restore && tab.restoreHistory === restore) tab.restoreHistory = null;
  };
  // The pending restore list stays on the tab until the restored page commits (did-navigate) or
  // the restore settles, so a session save during the wake still has the back/forward list.
  void ready
    .then(async () => {
      if (contents.isDestroyed()) {
        clearPendingRestore();
        return;
      }
      if (restore && tab.view?.webContents === contents) {
        try {
          await contents.navigationHistory.restore(restore);
          clearPendingRestore();
          return;
        } catch (error) {
          if (tab.view?.webContents !== contents) return;
          clearPendingRestore();
          // A navigation replaced the restore: leave that navigation alone.
          if (isAbortedNavigation(error)) throw error;
          // Stale or unusable entries: a plain load of the tab's own URL still wakes it.
          useScrollFallback = true;
          await contents.loadURL(target);
          return;
        }
      }
      await contents.loadURL(target);
    })
    .catch((error: unknown) => {
      if (tab.view?.webContents !== contents) {
        clearPendingRestore();
        return;
      }
      clearPendingRestore();
      // Superseded by a redirect, history replace or another load: not a failure.
      if (isAbortedNavigation(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      if (
        !tab.downloadStartedForCurrentLoad &&
        message.includes("ERR_FAILED")
      ) {
        return new Promise<void>((resolve) => setTimeout(resolve, 100)).then(
          () => {
            if (tab.view?.webContents !== contents) return;
            if (tab.downloadStartedForCurrentLoad) tab.error = null;
            else noteLoadRejection(tab, message, target);
            publishState(tab.win);
          },
        );
      }
      if (tab.downloadStartedForCurrentLoad) {
        tab.error = null;
        publishState(tab.win);
        return;
      }
      noteLoadRejection(tab, message, target);
      publishState(tab.win);
    });
}

/**
 * A loadURL rejection. did-fail-load usually reported the same failure first (with the URL and the
 * full-page decision): keep that. Otherwise (a provisional failure that never committed an error
 * page) record it with the same full-page rule, so a new or restored tab never ends up as a blank
 * page with a toast over it.
 */
function noteLoadRejection(
  tab: BrowserTab,
  message: string,
  url: string,
): void {
  if (tab.error !== null) return;
  tab.error = message;
  noteTabLoadError(
    tab,
    message,
    url,
    shouldShowFullPageError(parseLoadError(message).code),
  );
}

function activateTabInternal(id: string): boolean {
  const tab = getTab(id);
  if (!tab) return false;
  cancelOtherTabPrewake(id);
  const w = tab.win;
  if (w.activeTabId !== id) cancelActiveMacTrackpadSwipe();
  // A wake snapshot belongs to the tab it was shown for; switching away takes it down at once.
  endWakeSnapshot(w.window, id);
  // Opening a tab from another Space (palette, archive, extensions, a moved tab) shows that Space.
  const spaceChanged = tab.spaceId !== w.activeSpaceId;
  if (spaceChanged) {
    if (w.activeTabId) w.spaceActiveTabs.set(w.activeSpaceId, w.activeTabId);
    w.activeSpaceId = tab.spaceId;
  }
  w.spaceActiveTabs.set(tab.spaceId, id);
  // Opening a tab inside a collapsed group expands the group (as in Chrome).
  const collapsedGroup = w.groups.find(
    (group) => group.id === tab.groupId && group.collapsed,
  );
  if (collapsedGroup) collapsedGroup.collapsed = false;
  const previous = activeTabOf(w);
  const wasOnScreen = onScreenTabIds(w);
  if (previous && previous.id !== id) {
    hideLinkStatus(false, w.window);
    if (w.findState.open) closeFindBar(false, w);
  }
  // Best effort: grab the outgoing tab while it is still on screen for the tab overview, and keep
  // a larger copy to show if it is asleep the next time it is opened (wake-snapshot.ts).
  if (previous && previous.id !== id)
    void captureTabThumbnail(previous, wasShownLongEnough(previous));
  w.activeTabId = id;
  if (previous?.id !== id) tabShownAt.set(tab, Date.now());
  w.recentTabIds = noteRecentTab(w.recentTabIds, id);
  // Everything that left the screen starts its sleep clock; everything on it (both panes of a split) wakes.
  const nowOnScreen = onScreenTabIds(w);
  for (const goneId of wasOnScreen) {
    const gone = nowOnScreen.includes(goneId) ? undefined : findTab(goneId);
    if (gone && gone.win === w) markTabInactive(gone);
  }
  const shown = nowOnScreen
    .map((shownId) => findTab(shownId))
    .filter((candidate): candidate is BrowserTab => candidate?.win === w);
  // Woken from sleep onto the screen alone (not in a split): its snapshot covers the reload.
  const wakeUrl =
    shown.length === 1 && shown[0] === tab && !tab.view
      ? tab.pendingUrl || tab.lastUrl
      : null;
  for (const pane of shown) {
    // Only the tab waking from sleep under its picture keeps a snapshot; every live or split
    // pane drops any stored one (nothing retained for a page that is already awake).
    if (pane !== tab || wakeUrl === null) dropWakeSnapshot(pane.id);
    cancelSleepTimer(pane);
    pane.inactiveSince = null;
    pane.pauseAutoplayUntilVisited = false;
    ensureTabLoaded(pane);
  }
  // Attach the view before focusing it; a detached view can't take focus.
  applyTabBounds(w);
  for (const pane of shown) {
    const paneContents = pane.view?.webContents;
    if (pane !== tab && paneContents && !paneContents.isDestroyed())
      paneContents.send(BACKGROUND_YOUTUBE_AUTOPLAY_ALLOW_CHANNEL);
  }
  const contents = tab.view?.webContents;
  if (contents && !contents.isDestroyed()) {
    contents.send(BACKGROUND_YOUTUBE_AUTOPLAY_ALLOW_CHANNEL);
    // With Reader view open the keyboard belongs to the article, not the page under it.
    const focusTarget = readerViewFor(contents)?.webContents ?? contents;
    focusTarget.focus();
    recoverCrashedTabOnActivate(contents);
  }
  applyTabBounds(w);
  if (
    wakeUrl &&
    tab.view &&
    !tab.view.webContents.getURL() &&
    !tab.pdfEditor &&
    !readerViewFor(tab.view.webContents)
  ) {
    // A restored tab's first wake after a restart has no snapshot in memory: the saved one (never private).
    presentWakeSnapshot(
      w.window,
      tab.id,
      tab.view.webContents,
      onScreenPageBoundsOf(tab),
      wakeUrl,
      tab.isPrivate ? null : partitionForTab(tab),
    );
  } else if (wakeUrl) {
    dropWakeSnapshot(tab.id);
  }
  publishState(w);
  if (spaceChanged) publishSpaces(w);
  return true;
}

function showTabContextMenu(
  contents: WebContents,
  event: Event,
  params: ContextMenuParams,
): void {
  const tab = tabForContents(contents);
  const w = tab?.win ?? windowStateFor(getShellWindowFor(contents));
  if (!isLiveWindow(w)) return;
  const isBrowserPage = tab !== undefined;
  const editorTab = tab?.pdfEditor ? tab : undefined;
  const origin = isBrowserPage
    ? { x: w.browserBounds.x, y: w.browserBounds.y }
    : (getMainRendererOrigin(contents) ?? { x: 0, y: 0 });
  showBrowserContextMenu(event, contents, params, {
    window: w.window,
    pageActions: isBrowserPage,
    offsetX: origin.x,
    offsetY: origin.y,
    searchEngine: selectedSearchEngine,
    translationTarget: getBrowserTranslationTarget(),
    translatePage: (target) => {
      translateBrowserPage(target, w);
    },
    translateText: (text, target) => {
      translateBrowserText(text, target, w);
    },
    openInNewTab: (url) => {
      const id = createTab(
        url,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        false,
        false,
        w,
      );
      if (id) persistOpenTabs();
    },
    openInBackgroundTab: (url) => openBackgroundTab(url, false, w),
    openInGlance:
      isBrowserPage && editorTab === undefined && !tab.extensionPageOrigin
        ? (url) => {
            void openGlance(contents, url);
          }
        : undefined,
    pdfDocument: isBrowserPage && isShowingPdf(contents),
    printPage: isBrowserPage
      ? () => {
          void printPdf(contents).catch((error: unknown) =>
            console.warn("Could not print:", error),
          );
        }
      : undefined,
    editPdf:
      isBrowserPage && editorTab === undefined
        ? () => {
            if (tab) openPdfEditor(tab.id);
          }
        : undefined,
    pdfEditor: editorTab
      ? {
          save: () => sendPdfEditorCommand(contents, "save"),
          backToViewer: () => {
            closePdfEditor(editorTab.id);
          },
        }
      : undefined,
    takeScreenshot:
      isBrowserPage && isActiveTab(tab)
        ? () => {
            void runInWindow(tab.win.window, () => takeScreenshot("choose"));
          }
        : undefined,
    readerView:
      isBrowserPage &&
      editorTab === undefined &&
      readerStateFor(contents) !== null
        ? () => {
            void toggleReaderMode(contents);
          }
        : undefined,
    // Never offered for private tabs: a watcher would re-fetch the page outside the private session.
    // Not in private tabs (see addTabToReadingList).
    addToReadingList:
      isBrowserPage && editorTab === undefined && tab && !tab.isPrivate
        ? (target) => {
            if (target === "page") addTabToReadingList(tab.id);
            else addLinkToReadingList(target.url, target.title);
          }
        : undefined,
    watchPage:
      isBrowserPage &&
      editorTab === undefined &&
      tab &&
      !tab.isPrivate &&
      canWatchPage(contents.getURL())
        ? (mode) => {
            void watchPageFromTab(contents, mode, pageTitle(tab));
          }
        : undefined,
    // Always a user action, so private tabs read too (nothing about the text is kept).
    readAloud:
      isBrowserPage &&
      canOfferReadAloud({
        enabled: readAloudEnabled(),
        url: contents.getURL(),
        pdf: editorTab !== undefined || isShowingPdf(contents),
      })
        ? (target, selection) => {
            if (target === "stop" || target === "toggle")
              controlReadAloud(target);
            else
              void readAloudFromPage(contents, target, selection, {
                x: params.x,
                y: params.y,
              });
          }
        : undefined,
    readAloudState: readAloudMenuState(),
  });
}

type TabMenuExtrasProvider = (id: string) => MenuItemConstructorOptions[];
let tabMenuExtrasProvider: TabMenuExtrasProvider | null = null;

/** Extra tab context-menu items from feature modules (tab archive) that import this file. */
export function setBrowserTabMenuExtras(
  provider: TabMenuExtrasProvider | null,
): void {
  tabMenuExtrasProvider = provider;
}

function tabMenuExtras(id: string): MenuItemConstructorOptions[] {
  try {
    return tabMenuExtrasProvider?.(id) ?? [];
  } catch (error) {
    console.warn("Tab menu extras failed:", error);
    return [];
  }
}

/** Move Pin Left / Right, enabled when there is a pin on that side (the keyboard-free way to reorder pins). */
function pinnedTabMoveItems(tab: BrowserTab): MenuItemConstructorOptions[] {
  const pins = spaceTabsOf(tab.win, tab.spaceId)
    .filter((item) => item.pinned)
    .map((item) => item.id);
  return [
    {
      label: "Move Pin Left",
      enabled: pinStepBeforeId(pins, tab.id, -1) !== undefined,
      click: () => {
        stepPinnedTab(tab.id, -1);
      },
    },
    {
      label: "Move Pin Right",
      enabled: pinStepBeforeId(pins, tab.id, 1) !== undefined,
      click: () => {
        stepPinnedTab(tab.id, 1);
      },
    },
  ];
}

/** A tab-menu submenu, without the trailing separator a feature group ends with. */
function tabSubmenu(
  label: string,
  items: MenuItemConstructorOptions[],
): MenuItemConstructorOptions {
  const submenu = [...items];
  while (submenu.at(-1)?.type === "separator") submenu.pop();
  return {
    label,
    submenu:
      submenu.length > 0
        ? submenu
        : [{ label: "No actions available", enabled: false }],
  };
}

function showBrowserTabContextMenu(id: string): void {
  const tab = getTab(id);
  if (!tab || !isLiveWindow(tab.win)) return;
  const { activeTabId } = tab.win;
  const tabs = spaceTabsOf(tab.win, tab.spaceId);
  const origin = normalizeHttpOrigin(currentUrl(tab));
  const bookmarked = Boolean(origin && isUrlBookmarked(currentUrl(tab)));
  const sidebarPinned = Boolean(origin && isBrowserPinnedSite(currentUrl(tab)));
  const items: MenuItemConstructorOptions[] = [
    tabSubmenu("Copy Link", [
      {
        label: "Copy Link",
        ...tabMenuAccelerator("copyLink"),
        enabled: Boolean(origin),
        click: () => clipboard.writeText(currentUrl(tab)),
      },
      {
        label: "Copy Clean Link",
        ...tabMenuAccelerator("copyCleanLink"),
        enabled: Boolean(origin),
        click: () => clipboard.writeText(cleanLinkUrl(currentUrl(tab))),
      },
    ]),
    { type: "separator" },
    {
      label: bookmarked ? "Remove Bookmark" : "Bookmark Tab",
      ...tabMenuAccelerator("bookmark"),
      enabled: Boolean(origin),
      click: () => toggleTabBookmark(id),
    },
    tabSubmenu("Bookmarks and Reading", [
      {
        label: "Bookmark All Tabs…",
        ...tabMenuAccelerator("bookmarkAllTabs"),
        click: () => {
          bookmarkAllBrowserTabs();
        },
      },
      // Never for private tabs: the Reading List keeps (and will sync) what it saves.
      {
        label: "Add to Reading List",
        ...tabMenuAccelerator("readingList"),
        enabled: Boolean(origin) && !tab.isPrivate,
        click: () => addTabToReadingList(id),
      },
    ]),
    {
      label: sidebarPinned ? "Unpin Site from Sidebar" : "Pin Site to Sidebar",
      enabled: canToggleBrowserPinnedSite(currentUrl(tab)),
      click: () => {
        toggleSidebarPinnedSite(id);
      },
    },
    {
      label: tab.pinned ? "Unpin Tab" : "Pin Tab",
      ...tabMenuAccelerator("pin"),
      click: () => setBrowserTabPinned(id, !tab.pinned),
    },
    {
      label: "Duplicate Tab",
      ...tabMenuAccelerator("duplicate"),
      click: () => {
        void duplicateBrowserTab(id);
      },
    },
    {
      label: "Reload Tab",
      ...tabMenuAccelerator("reload"),
      click: () => reloadBrowserTab(id),
    },
    { type: "separator" },
    tabSubmenu("Tab Actions", [
      ...(tab.pinned ? pinnedTabMoveItems(tab) : []),
      {
        label: "Pop Out to Mini Window",
        ...tabMenuAccelerator("miniWindow"),
        enabled: canPopOutTab(tab),
        click: () => {
          void popOutTabToMiniWindow(id);
        },
      },
      // Hidden with the menu bar icon set to Never.
      ...(getMiniWindowSettings().menuBarIcon === "never"
        ? []
        : [
            {
              label: "Open in Menu Bar",
              enabled: canPopOutTab(tab),
              click: () => {
                void popOutTabToMenuBar(id);
              },
            },
          ]),
      {
        label: "Suspend Tab",
        enabled: !isTabOnScreen(tab) && tab.view !== null,
        click: () => {
          suspendBrowserTab(id);
        },
      },
      {
        label: "Suspend Other Tabs",
        enabled: tabs.some(
          (candidate) =>
            candidate.id !== id &&
            candidate.id !== activeTabId &&
            !isTabOnScreen(candidate) &&
            candidate.view !== null,
        ),
        click: () => suspendOtherBrowserTabs(id),
      },
    ]),
    tabSubmenu("Split View", splitTabMenuItems(tab)),
    tabSubmenu("Organize", [
      ...groupTabMenuItems(tab),
      ...spaceTabMenuItems(tab),
      ...moveTabMenuItems(tab),
    ]),
    tabSubmenu("Close and Archive", [
      {
        label: "Close Tabs Above",
        enabled: tabs.some(
          (_candidate, index) =>
            index < tabs.findIndex((entry) => entry.id === id),
        ),
        click: () => closeBrowserTabsRelative(id, "above"),
      },
      {
        label: "Close Tabs Below",
        enabled: tabs.some(
          (_candidate, index) =>
            index > tabs.findIndex((entry) => entry.id === id),
        ),
        click: () => closeBrowserTabsRelative(id, "below"),
      },
      {
        label: "Close Other Tabs",
        ...tabMenuAccelerator("closeOthers"),
        enabled: tabs.length > 1,
        click: () => closeBrowserTabsRelative(id, "others"),
      },
      // Feature items bring their own trailing separator.
      ...tabMenuExtras(id),
    ]),
    { type: "separator" },
    {
      label: "Close Tab",
      ...tabMenuAccelerator("close"),
      click: () => closeBrowserTab(id),
    },
  ];
  Menu.buildFromTemplate(items).popup({ window: tab.win.window });
}

/** "Move to New Window" plus one "Move to <window>" per other window the tab may go to. */
function moveTabMenuItems(tab: BrowserTab): MenuItemConstructorOptions[] {
  const targets = windowStates.filter(
    (w) => w !== tab.win && !w.mini && isLiveWindow(w) && canMoveTabTo(tab, w),
  );
  return [
    {
      label: "Move to New Window",
      enabled: tab.win.tabs.length > 1,
      click: () => {
        moveBrowserTabToNewWindow(tab.id);
      },
    },
    ...targets.map((w): MenuItemConstructorOptions => ({
      label: `Move to ${browserWindowLabel(w.window)}`,
      click: () => {
        moveBrowserTabToWindow(tab.id, w.window);
      },
    })),
  ];
}

function resolveBrowserViewPreload(): string | null {
  const preload = "mac-trackpad-swipe.cjs";
  const mainDirectory = dirname(fileURLToPath(import.meta.url));
  const appPath = app.getAppPath();
  const candidates = [
    join(mainDirectory, "../preload", preload),
    join(mainDirectory, "../../preload", preload),
    join(appPath, "out/preload", preload),
    join(appPath, "src/preload", preload),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * Google rejects sign-in inside Electron ("This browser or app may not be
 * secure"). Hand its sign-in pages to the native WebKit helper, import the
 * session it returns, then continue where the page was headed.
 */
let lastGoogleSignInImportAt = 0;
const GOOGLE_SIGN_IN_LOOP_GUARD_MS = 2 * 60 * 1000;
// The cancelled load a hand-off leaves behind is not an address error.
const googleHandOffAt = new WeakMap<Electron.WebContents, number>();

function handOffGoogleSignIn(
  contents: Electron.WebContents,
  url: string,
): boolean {
  // The WebKit sign-in imports into the profile session; a Space with its own logins signs in in the tab.
  if (contents.session !== getBrowserSession()) return false;
  if (
    !isWebKitGoogleSignInAvailable() ||
    !shouldHandOffSignIn(url, hasGoogleSessionCookie())
  )
    return false;
  // If Google sends us straight back to sign-in right after an import, it did
  // not accept the session in Electron; don't trap the user in a pop-up loop.
  if (Date.now() - lastGoogleSignInImportAt < GOOGLE_SIGN_IN_LOOP_GUARD_MS) {
    console.warn(
      "[google sign-in] Google asked for sign-in again right after an import; leaving it in the tab.",
    );
    return false;
  }
  const continueUrl = signInContinueUrl(url);
  googleHandOffAt.set(contents, Date.now());
  void runWebKitGoogleSignIn(continueUrl).then((result) => {
    if (contents.isDestroyed()) return;
    if (result === "signed-in") {
      lastGoogleSignInImportAt = Date.now();
      void contents.loadURL(continueUrl).catch(() => {});
    } else if (result === "failed")
      console.warn(
        "[google sign-in] WebKit sign-in failed; the session was not imported.",
      );
  });
  return true;
}

/**
 * TorBox's Turnstile challenge is assigned a broken round in Chromium, so login never completes.
 * WebKit passes it; hand the login to the native WebKit helper, import its cookies and reload.
 */
const TORBOX_HANDOFF_DEDUPE_MS = 10 * 1000;
const torBoxHandOffAt = new WeakMap<Electron.WebContents, number>();

/**
 * Fire-and-forget: never block the tab's own navigation (the Chromium page may fail the challenge,
 * but the helper can still succeed). Re-check on every TorBox visit unless a session already exists,
 * so a retry after a failed or cancelled helper works.
 */
async function maybeHandOffTorBoxLogin(
  contents: Electron.WebContents,
  url: string,
): Promise<boolean> {
  if (!isTorBoxUrl(url)) return false;
  console.info(
    "[webkit-login] TorBox navigation:",
    url,
    contents.session === getBrowserSession()
      ? "(profile session)"
      : "(other session)",
  );
  const skip = (reason: string): boolean => {
    console.info(`[webkit-login] no hand-off: ${reason} — ${url}`);
    return false;
  };
  if (contents.isDestroyed()) return false;
  if (!isWebKitLoginAvailable())
    return skip("helper binary not found at out/native/webkit-login");
  // A real logged-in session needs no helper. Cloudflare/analytics cookies from a challenge-only
  // helper run do not count — they were exactly what made the hand-off skip while still logged out.
  try {
    const cookies = await contents.session.cookies.get({
      url: "https://www.torbox.app/",
    });
    const sessionCookies = cookies.filter((cookie) =>
      isTorBoxSessionCookie(cookie.name, cookie.httpOnly),
    );
    if (sessionCookies.length > 0)
      return skip(
        `TorBox session already present (${sessionCookies.map((c) => c.name).join(", ")})`,
      );
  } catch (error) {
    console.warn("[webkit-login] could not read TorBox cookies:", error);
  }
  // TorBox keeps its signed-in state in localStorage. Check it in the page: a login link in the SPA
  // navigates to the home page without a /login event, so a path check alone can never catch it.
  try {
    const keys = (await contents.executeJavaScript(
      `Object.keys(localStorage).filter(k => /token|auth|session|user|login/i.test(k))`,
      true,
    )) as string[];
    if (Array.isArray(keys) && keys.length > 0)
      return skip(
        `TorBox session already present (localStorage: ${keys.join(", ")})`,
      );
  } catch (error) {
    console.warn("[webkit-login] could not read TorBox localStorage:", error);
  }
  const last = torBoxHandOffAt.get(contents);
  if (last !== undefined && Date.now() - last < TORBOX_HANDOFF_DEDUPE_MS)
    return skip("duplicate navigation (recent hand-off)");
  torBoxHandOffAt.set(contents, Date.now());
  console.info("[webkit-login] handing TorBox login to WebKit:", url);
  const result = await runWebKitLogin(
    TORBOX_LOGIN_URL,
    [TORBOX_COOKIE_DOMAIN],
    async (localStorage) => {
      if (!localStorage || contents.isDestroyed()) return;
      let entries: Array<[string, string]>;
      try {
        const parsed = JSON.parse(localStorage) as Record<string, unknown>;
        entries = Object.entries(parsed).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        );
      } catch {
        return;
      }
      if (entries.length === 0) return;
      // The tab is on torbox.app (that's what triggered the hand-off), so the storage belongs to
      // the right origin. Let an in-flight load finish before writing to it.
      if (contents.isLoading())
        await new Promise<void>((resolve) =>
          contents.once("did-finish-load", () => resolve()),
        );
      if (contents.isDestroyed()) return;
      const script = `(function(){const e=${JSON.stringify(entries)};let n=0;for(let i=0;i<e.length;i++){try{localStorage.setItem(e[i][0],e[i][1]);n++}catch(_){}}return n})()`;
      try {
        const count = await contents.executeJavaScript(script, true);
        console.info(
          `[webkit-login] imported ${count} localStorage value(s) into the TorBox session.`,
        );
        await contents.reload();
      } catch (error) {
        console.warn("[webkit-login] could not import localStorage:", error);
      }
    },
    contents.session,
  );
  torBoxHandOffAt.delete(contents);
  if (result === "signed-in" && !contents.isDestroyed())
    void contents.loadURL("https://www.torbox.app/").catch(() => {});
  return result === "signed-in";
}

/** The TorBox login link is handled in-page by its SPA; the preload forwards the click here. */
export function requestTorBoxWebKitLogin(contents: Electron.WebContents): void {
  if (contents.isDestroyed()) return;
  const url = contents.getURL();
  if (!isTorBoxUrl(url)) return;
  void maybeHandOffTorBoxLogin(contents, url);
}

/** What a tab's popups need from the browser: links out of them open as tabs in the tab's window. */
function pagePopupHost(tab: BrowserTab): PagePopupHost {
  return {
    openTab: (url, activate) => {
      if (!isLiveWindow(tab.win)) return;
      if (!activate) return openBackgroundTab(url, tab.isPrivate, tab.win);
      if (
        createTab(
          url,
          selectedSearchEngine,
          true,
          false,
          false,
          false,
          undefined,
          undefined,
          tab.isPrivate,
          false,
          tab.win,
        )
      )
        persistOpenTabs();
    },
    handOffSignIn: (contents, url) => {
      if (tab.isPrivate) return false;
      if (handOffGoogleSignIn(contents, url)) return true;
      void maybeHandOffTorBoxLogin(contents, url);
      return false;
    },
  };
}

/** A site tab's webPreferences (Glance pages get the same, so a promoted glance is a normal tab). */
function tabWebPreferences(
  tab: BrowserTab,
  pauseAutoplay = tab.pauseAutoplayUntilVisited,
): Electron.WebPreferences {
  const needsBrowserViewPreload =
    process.platform === "darwin" || pauseAutoplay;
  const browserViewPreload = needsBrowserViewPreload
    ? resolveBrowserViewPreload()
    : null;
  const preload = tab.extensionPreloadPath ?? browserViewPreload;
  return {
    ...(preload ? { preload } : {}),
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    // Run the session's sandboxed ad-filter preload in iframes too, so
    // embedded players (YouTube embeds) and ad frames get scriptlets/CSS.
    // Remote pages still get no Node.js: sandbox stays on.
    nodeIntegrationInSubFrames: true,
    // Private tabs: the in-memory session. Otherwise the tab's Space partition (Default = the profile one).
    ...(tab.isPrivate
      ? { session: getPrivateSession() }
      : { session: pageSessionForTab(tab) }),
    // On for every tab; the session decides (private tabs: off unless the user opts in).
    spellcheck: true,
    // Explicit: background tabs must be throttled (timers, rAF) once they leave the screen.
    backgroundThrottling: true,
  };
}

/**
 * May a page hand `url` to an external app? Communication schemes (mailto/tel/sms/facetime) always
 * may — clicking such a link is the consent, as in Chrome; every other app scheme needs the
 * site's "Open external apps" switch. Used where Electron gives no gesture signal (will-navigate,
 * window-open); the session permission handler in proxy.ts mirrors the same rules as a backstop.
 */
function pageExternalAllowed(sourceUrl: string, url: string): boolean {
  const scheme = externalProtocolScheme(url);
  if (!scheme) return false;
  if (isPageSafeExternalScheme(scheme)) return true;
  return getBrowserSiteSettings(sourceUrl)?.allowOpenExternal === true;
}

function canonicalExternalUrl(url: string): string {
  try {
    return new URL(url).toString();
  } catch {
    return url;
  }
}

/**
 * `opened`: the contents Chromium already made for a page's window.open / target=_blank (see
 * openPageMadeTab), or a promoted Glance's view (glance.ts), taken over as is. It keeps the opener's process, session and window.opener, which a blob: URL
 * needs to resolve; its webPreferences are the opener's, so ours below are not applied.
 */
function createTabView(
  tab: BrowserTab,
  opened?:
    | {
        webContents: Electron.WebContents;
        webPreferences?: Electron.WebPreferences;
      }
    | { view: WebContentsView },
): WebContentsView | null {
  if (!isLiveWindow(tab.win)) return null;
  if (tab.pdfEditor) return createPdfEditorView(tab);
  // A promoted Glance brings its whole view (a webContents can't move to a second view).
  const view =
    opened && "view" in opened
      ? opened.view
      : opened
        ? new WebContentsView({
            webContents: opened.webContents,
            ...(opened.webPreferences
              ? { webPreferences: opened.webPreferences }
              : {}),
          })
        : new WebContentsView({
            webPreferences: tabWebPreferences(tab),
          });
  tab.view = view;
  // Site tabs are always below the local toolbar, sidebar, and full-app surfaces. applyTabBounds
  // attaches the view (at index 0) only while it is the tab on screen. Start at the page-area size
  // so the first load lays out at its real width (no 0-width layout + resize on first show).
  view.setBounds(initialPageViewBounds(tab.win.browserBounds));
  // Not on screen until applyTabBounds attaches it (getVisible() == on screen for every page view).
  view.setVisible(false);

  const contents = view.webContents;
  // Many features attach their own once('destroyed') cleanup to each tab (11+ on a busy tab).
  // That is expected, not a leak: raise Node's default so it doesn't warn on every such tab.
  contents.setMaxListeners(20);
  bindContentsToWindow(contents, tab.win.window);
  attachNetworkInspector(tab.id, contents);
  attachTabSafety(contents);
  if (!tab.extensionPageOrigin) attachReaderDetection(contents);
  const isCurrentContents = (): boolean => tab.view?.webContents === contents;
  // Anything that may change how the page looks invalidates its last picture (captureTabThumbnail).
  const pictureChanged = (): void => {
    if (isCurrentContents()) tabPictureChanged(tab);
  };
  contents.on("input-event", (_event, input) => {
    if (inputMayChangePage(input)) pictureChanged();
  });
  contents.on("did-navigate", pictureChanged);
  contents.on("did-navigate-in-page", pictureChanged);
  contents.on("did-stop-loading", pictureChanged);
  contents.on("did-frame-finish-load", pictureChanged);
  contents.on("page-title-updated", pictureChanged);
  contents.on("zoom-changed", pictureChanged);
  contents.on("found-in-page", pictureChanged);
  // Playing media always counts as a changed picture. (The speaker follows audibility instead: trackTabAudio.)
  contents.on("media-started-playing", () => {
    if (isCurrentContents()) tabsPlayingMedia.add(tab);
  });
  contents.on("media-paused", () => {
    if (isCurrentContents()) {
      tabsPlayingMedia.delete(tab);
      tabPictureChanged(tab);
    }
  });
  contents.once("destroyed", () => tabsPlayingMedia.delete(tab));
  contents.on("before-mouse-event", (_event, mouseEvent) => {
    if (!isCurrentContents()) return;
    if (tab.win.splits.length > 0) {
      notifySplitPagePointer(tab.win.window, mouseEvent);
      // Clicking the other pane of a split focuses it.
      if (
        mouseEvent.type === "mouseDown" &&
        !isActiveTab(tab) &&
        isTabOnScreen(tab)
      )
        focusSplitPane(tab.id, false);
    }
    if (!isActiveTab(tab)) {
      if (mouseEvent.type === "mouseMove" && isTabOnScreen(tab))
        avoidLinkStatusPointer(mouseEvent.x, mouseEvent.y, tab.win.window);
      return;
    }
    // The sidebar reveal reads window x; a split pane's view doesn't start at the page area's left edge.
    const bounds = pageBoundsOf(tab);
    const offsetX = bounds.x - tab.win.browserBounds.x;
    handleBrowserPageMouseEvent(
      {
        type: mouseEvent.type,
        x: offsetX ? mouseEvent.x + offsetX : mouseEvent.x,
        windowX: mouseEvent.x + bounds.x,
        windowY: mouseEvent.y + bounds.y,
      },
      tab.win.window,
    );
    if (mouseEvent.type === "mouseMove")
      avoidLinkStatusPointer(mouseEvent.x, mouseEvent.y, tab.win.window);
    if (isCopyImageClick(mouseEvent)) {
      void copyImageAtPoint(contents, mouseEvent.x, mouseEvent.y).then(
        (copied) => {
          if (copied)
            flashLinkStatus(
              "Image copied",
              pageBoundsOf(tab),
              undefined,
              tab.win.window,
            );
        },
      );
    }
  });
  // Keyboard focus landing in the other pane (Tab key, a page focusing itself on click) focuses that pane.
  contents.on("focus", () => {
    if (isCurrentContents() && !isActiveTab(tab) && isTabOnScreen(tab))
      focusSplitPane(tab.id, false);
  });
  contents.on("update-target-url", (_event, url) => {
    if (!isCurrentContents()) return;
    // Link hovers for Glance's hook (glance-entry.ts); a no-op with no listeners.
    emitGlanceLinkHover(contents, url);
    if (!isTabOnScreen(tab)) return;
    // The mini window has no link status bubble (no shell surfaces to stack it under).
    if (!tab.win.mini) showLinkStatus(url, pageBoundsOf(tab), tab.win.window);
    // Resting on a link for ~200 ms preconnects its origin in this tab's own session.
    noteLinkHover(contents, url, () => networkContextForTab(tab));
  });
  contents.on("found-in-page", (_event, result) => {
    const { findState } = tab.win;
    if (!isCurrentContents() || findState.tabId !== tab.id || !findState.open)
      return;
    findState.result = {
      activeMatchOrdinal: result.activeMatchOrdinal,
      matches: result.matches,
      finalUpdate: result.finalUpdate,
    };
    publishFindState(tab.win);
  });
  // Ctrl/Cmd + mouse wheel (and Windows precision-touchpad zoom) step the page zoom like Chrome.
  contents.on("zoom-changed", (_event, direction) => {
    const action = zoomActionForWheel(direction);
    if (action && isCurrentContents()) zoomTab(tab, action);
  });
  contents.on("context-menu", (event, params) =>
    showTabContextMenu(contents, event, params),
  );
  // A background tab whose renderer died (crash, OOM, or "Kill process" in Task Manager) goes to
  // sleep instead of holding a dead view; selecting it reloads it. The active tab keeps its view
  // so Reload works in place.
  contents.on("render-process-gone", (_event, details) => {
    if (
      details.reason === "clean-exit" ||
      !isCurrentContents() ||
      isTabOnScreen(tab)
    )
      return;
    setImmediate(() => {
      if (isCurrentContents() && !isTabOnScreen(tab))
        hibernateTab(tab, { reason: "crashed" });
    });
  });
  if (!tab.extensionPageOrigin) attachPagePopups(contents, pagePopupHost(tab));
  trackTabMediaSession(contents);
  trackTabAudio(contents, () => {
    if (isCurrentContents()) publishTabs(tab.win);
  });
  trackTabMedia(contents, () => {
    if (isCurrentContents() && isActiveTab(tab)) publishState(tab.win);
  });
  contents.on("media-started-playing", () => {
    if (
      !isCurrentContents() ||
      !tab.pauseAutoplayUntilVisited ||
      isTabOnScreen(tab) ||
      contents.isDestroyed()
    )
      return;
    void contents
      .executeJavaScript(
        `
      for (const media of document.querySelectorAll('video, audio')) {
        if (!media.paused && !media.ended) media.pause()
      }
    `,
      )
      .catch(() => undefined);
  });
  enablePagePinchZoom(contents);
  contents.setWindowOpenHandler((details) => {
    if (
      tab.extensionPageOrigin &&
      tab.extensionPreloadPath &&
      isBrambleExtensionUrl(details.url, tab.extensionPageOrigin)
    ) {
      openExtensionPageTab(
        details.url,
        tab.extensionPageOrigin,
        tab.extensionPreloadPath,
        tab.extensionPageOwner ?? "bramble",
      );
      return { action: "deny" };
    }
    // Shift+click on a link: peek at it in a Glance over this page instead of a new window
    // (Settings → General; off keeps the old Shift+click behaviour below).
    if (
      !tab.extensionPageOrigin &&
      !tab.pdfEditor &&
      isShiftClickLinkOpen(details) &&
      isGlanceableUrl(details.url) &&
      glanceShiftClickEnabled()
    ) {
      // No glance sheet in the small mini window: the link opens as a background tab in the browser.
      if (tab.win.mini) openBackgroundTab(details.url, tab.isPrivate, tab.win);
      else void openGlance(contents, details.url);
      return { action: "deny" };
    }
    // blob:/data: links and window.open(blobUrl): let Chromium make the new contents (same process,
    // session and opener, or the blob won't resolve) and adopt it as a tab. Same popup rules as http(s).
    if (
      !tab.extensionPageOrigin &&
      pageMadeUrlKind(details.url) &&
      isLiveWindow(tab.win)
    ) {
      const inTab =
        details.disposition === "background-tab" ||
        details.disposition === "foreground-tab" ||
        getBrowserSiteSettings(contents.getURL())?.openPopupsInTabs;
      if (!inTab) return { action: "deny" };
      const activate = details.disposition !== "background-tab";
      return {
        action: "allow",
        outlivesOpener: true,
        createWindow: (options) =>
          openPageMadeTab(tab, details.url, activate, options),
      };
    }
    // A sized window.open right after a click or key press (Disqus/OAuth sign-in, 3-D Secure): a
    // real popup that keeps window.opener, like Chrome. "Open pop-ups in tabs" keeps them as tabs.
    if (
      !tab.extensionPageOrigin &&
      !getBrowserSiteSettings(contents.getURL())?.openPopupsInTabs
    ) {
      const popup = userPopupResponse(contents, details);
      if (popup) return popup;
    }
    const disposition = pageNavigationDisposition(
      contents.getURL(),
      details.url,
    );
    if (disposition === "external") {
      // A mail/chat/meeting link opened in a new window: hand it to the app, never a tab.
      if (pageExternalAllowed(contents.getURL(), details.url))
        openExternalProtocol(canonicalExternalUrl(details.url));
      return { action: "deny" };
    }
    const target =
      disposition === "allow"
        ? resolveNavigationTarget(details.url, selectedSearchEngine)
        : null;
    if (target && isNavigableUrl(target)) {
      if (tab.extensionPageOwner === "web-store") {
        // Links from an extension's options page open as ordinary Surffish tabs.
        const activate = details.disposition !== "background-tab";
        if (
          createTab(
            target,
            selectedSearchEngine,
            activate,
            false,
            false,
            false,
            undefined,
            activate ? undefined : backgroundInsertAt(tab.win),
            false,
            false,
            tab.win,
          )
        )
          persistOpenTabs();
      } else if (details.disposition === "background-tab") {
        openBackgroundTab(target, tab.isPrivate, tab.win);
      } else if (
        details.disposition === "foreground-tab" ||
        getBrowserSiteSettings(contents.getURL())?.openPopupsInTabs
      ) {
        // target=_blank links (and window.open without popup features) are 'foreground-tab': open them
        // like a normal new tab. Only real popups ('new-window', with size features) stay behind the site toggle.
        const popupTabId = createTab(
          target,
          selectedSearchEngine,
          true,
          false,
          false,
          false,
          undefined,
          undefined,
          tab.isPrivate,
          false,
          tab.win,
        );
        if (popupTabId) persistOpenTabs();
      }
    }
    return { action: "deny" };
  });
  contents.on("before-input-event", (event, inputEvent) => {
    if (dispatchExtensionCommand(inputEvent)) {
      event.preventDefault();
      return;
    }
    if (isFocusAddressShortcut(inputEvent)) {
      event.preventDefault();
      sendFocusAddressToVisibleRenderer(tab.win.window);
      return;
    }
    if (
      inputEvent.type !== "keyDown" ||
      (!inputEvent.control && !inputEvent.meta)
    )
      return;
    if (handleBrowserShortcutInput(inputEvent, tab.id)) event.preventDefault();
  });
  contents.on("will-navigate", (event, url) => {
    if (isExtensionPage(tab, url)) return;
    // A page's own blob:/data: link. Chromium still blocks top-level data: documents (downloads pass).
    if (!tab.extensionPageOrigin && pageMadeUrlKind(url)) return;
    const sourceUrl = contents.getURL();
    const disposition = pageNavigationDisposition(sourceUrl, url);
    if (disposition === "external") {
      event.preventDefault();
      if (pageExternalAllowed(sourceUrl, url))
        openExternalProtocol(canonicalExternalUrl(url));
      return;
    }
    if (disposition !== "allow") return event.preventDefault();
    if (!tab.isPrivate && handOffGoogleSignIn(contents, url))
      return event.preventDefault();
    if (!tab.isPrivate) void maybeHandOffTorBoxLogin(contents, url);
  });
  contents.on("will-redirect", (event, url, _isInPlace, isMainFrame) => {
    if (
      !isExtensionPage(tab, url) &&
      pageNavigationDisposition(contents.getURL(), url, true) !== "allow"
    )
      return event.preventDefault();
    if (isMainFrame && !tab.isPrivate && handOffGoogleSignIn(contents, url))
      return event.preventDefault();
    if (isMainFrame && !tab.isPrivate)
      void maybeHandOffTorBoxLogin(contents, url);
  });
  contents.on("did-start-loading", () => {
    if (!isCurrentContents()) return;
    tab.error = null;
    publishState(tab.win);
  });
  contents.on("did-start-navigation", (_event, url, isInPlace, isMainFrame) => {
    if (isCurrentContents() && isMainFrame && !isInPlace)
      tab.showingPdf = false;
    if (
      !isCurrentContents() ||
      !isMainFrame ||
      (!isNavigableUrl(url) && !isExtensionPage(tab, url))
    )
      return;
    if (!isInPlace && isActiveTab(tab)) hideLinkStatus(false, tab.win.window);
    tab.downloadStartedForCurrentLoad = false;
    tab.lastUrl = url;
    // Same document (pushState / replaceState / #hash): same icon, which stays.
    if (!isInPlace) {
      tab.faviconUrl = /^https?:\/\//i.test(url)
        ? getCachedBrowserSiteFavicon(url)
        : null;
      tab.faviconSource = null;
      tab.faviconRevision += 1;
    }
    persistOpenTabs();
    publishTabs(tab.win);
  });
  contents.on("page-favicon-updated", (_event, favicons) => {
    if (!isCurrentContents()) return;
    const pageUrl = contents.getURL();
    if (!/^https?:\/\//i.test(pageUrl)) return;
    const faviconUrl = favicons
      .map(
        (candidate) =>
          normalizeFaviconUrl(candidate) ??
          normalizeCachedFaviconDataUrl(candidate),
      )
      .find((candidate): candidate is string => candidate !== null);
    if (!faviconUrl) return;
    showTabFavicon(tab, contents, pageUrl, faviconUrl, ++tab.faviconRevision);
  });
  contents.on("did-stop-loading", () => {
    if (!isCurrentContents()) return;
    tab.showingPdf = isShowingPdf(contents);
    publishState(tab.win);
    refreshTabFavicon(tab);
  });
  // The built-in PDF viewer is a child frame; notice it (and its absence) as soon as frames load.
  contents.on("did-frame-finish-load", (_event, isMainFrame) => {
    if (!isCurrentContents() || isMainFrame) return;
    const showingPdf = isShowingPdf(contents);
    if (showingPdf === tab.showingPdf) return;
    tab.showingPdf = showingPdf;
    if (isActiveTab(tab)) publishState(tab.win);
  });
  contents.on("did-navigate", (_event, url) => {
    if (!isCurrentContents()) return;
    // The restored list has committed (or the user navigated elsewhere): live history takes over.
    tab.restoreHistory = null;
    // Something committed: no longer a tab that only exists for a download.
    tab.closeIfOnlyDownload = false;
    applySavedZoom(tab, url);
    applyTabVolumeForUrl(tab, url);
    const { findState } = tab.win;
    if (findState.open && findState.tabId === tab.id) {
      // A new document: the old matches are gone, so search the new page for the same text.
      findState.result = null;
      if (findState.text)
        contents.findInPage(findState.text, { findNext: true });
      publishFindState(tab.win);
    }
    tab.lastUrl = url;
    persistOpenTabs();
    publishState(tab.win);
    if (!tab.isPrivate && /^https?:\/\//i.test(url)) {
      recordBrowsingVisit(url, pageTitle(tab));
      notifyHistoryChanged();
    }
  });
  contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isCurrentContents() || !isMainFrame) return;
    resetMacTrackpadSwipeFor(contents);
    tab.lastUrl = url;
    persistOpenTabs();
    publishState(tab.win);
    if (!tab.isPrivate && /^https?:\/\//i.test(url)) {
      recordBrowsingVisit(url, pageTitle(tab));
      notifyHistoryChanged();
    }
  });
  contents.on("page-title-updated", (_event, title) => {
    if (!isCurrentContents()) return;
    const trimmed = title.trim();
    if (trimmed) tab.savedTitle = { url: contents.getURL(), title: trimmed };
    if (!tab.isPrivate) updateLatestVisitTitle(contents.getURL(), title);
    publishState(tab.win);
    refreshTabFavicon(tab);
    notifyHistoryChanged();
  });
  contents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isCurrentContents() || !isMainFrame) return;
      resetMacTrackpadSwipeFor(contents);
      if (errorCode === -3) return;
      if (tab.downloadStartedForCurrentLoad) {
        tab.error = null;
        publishState(tab.win);
        return;
      }
      tab.error = `${errorDescription} (${errorCode})`;
      noteTabLoadError(
        tab,
        tab.error,
        validatedURL,
        shouldShowFullPageError(errorCode),
      );
      publishState(tab.win);
    },
  );
  contents.on("did-stop-loading", () => {
    setTimeout(() => {
      // Overview open and tab switches capture fresh shots anyway; only seed tabs that have none,
      // so ordinary page loads don't pay for a full-page capture + JPEG encode on the main thread.
      if (
        isCurrentContents() &&
        isActiveTab(tab) &&
        !isTabOverviewOpen(tab.win.window) &&
        !tabThumbnails.has(tab.id) &&
        !pendingPictures.has(tab.id)
      )
        void captureTabThumbnail(tab);
    }, 700);
  });
  contents.on("destroyed", () => {
    if (activeMacTrackpadSwipe?.contents === contents) {
      activeMacTrackpadSwipe = null;
      nextMacTrackpadSwipeToken += 1;
    }
    detachNetworkInspector(contents);
    if (!isCurrentContents()) return;
    removeDestroyedTab(tab);
  });
  return view;
}

/** A tab's page went away underneath it (not through closeBrowserTab): drop the tab and pick another. */
function removeDestroyedTab(tab: BrowserTab): void {
  disposeStashedPdfSource(tab);
  const w = tab.win;
  const index = w.tabs.findIndex((candidate) => candidate.id === tab.id);
  if (index < 0) return;
  const { groups, partners } = removeTabFromSplits(w.splits, tab.id);
  w.splits = groups;
  w.tabs.splice(index, 1);
  if (w.activeTabId === tab.id) {
    w.activeTabId = null;
    const replacement =
      findTab(partners[0]) ?? neighbourInSpace(w.tabs, index, tab.spaceId);
    if (replacement) activateTabInternal(replacement.id);
    else if (isLiveWindow(w)) newBrowserTab(undefined, undefined, w);
  }
  publishState(w);
}

/**
 * A page opened a blob:/data: URL in a new tab. `options.webContents` is the contents Chromium
 * already created for it (Electron's createWindow contract: return exactly that one); it navigates
 * itself, so the tab never loads anything from main.
 */
function openPageMadeTab(
  opener: BrowserTab,
  url: string,
  activate: boolean,
  options: Electron.BrowserWindowConstructorOptions,
): Electron.WebContents {
  const opened = (options as { webContents?: Electron.WebContents })
    .webContents;
  const id = createTab(
    undefined,
    selectedSearchEngine,
    activate,
    true,
    false,
    false,
    undefined,
    undefined,
    opener.isPrivate,
    false,
    opener.win,
    opener.spaceId,
  );
  const tab = id ? findTab(id) : undefined;
  if (!tab || !opened) {
    // Can't happen while the opener's window is live (checked before allowing); hand back a dead end.
    if (tab) closeBrowserTab(tab.id, false);
    return opened ?? new WebContentsView().webContents;
  }
  tab.lastUrl = url;
  tab.pendingUrl = "";
  tab.faviconUrl = null;
  tab.faviconSource = null;
  tab.closeIfOnlyDownload = true;
  const view = createTabView(tab, {
    webContents: opened,
    webPreferences: options.webPreferences,
  });
  if (view && isActiveTab(tab)) tab.inactiveSince = null;
  applyTabBounds(tab.win);
  if (isActiveTab(tab)) view?.webContents.focus();
  else scheduleTabSleep(tab);
  publishState(tab.win);
  return opened;
}

/**
 * The PDF editor runs in a tab of its own kind: the isolated editor session (no network, the
 * surffish-pdf:// scheme only), its narrow preload, and no page-level extras (ad-filter preload,
 * swipe preload, network inspector). Only main ever navigates it.
 */
function createPdfEditorView(tab: BrowserTab): WebContentsView | null {
  if (!isLiveWindow(tab.win)) return null;
  const preload = pdfEditorPreloadPath();
  if (!preload) {
    console.warn("[pdf editor] preload missing; editor unavailable");
    return null;
  }
  const view = new WebContentsView({
    webPreferences: {
      preload,
      session: getPdfEditorSession(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      nodeIntegrationInSubFrames: false,
      spellcheck: !tab.isPrivate,
      backgroundThrottling: true,
    },
  });
  tab.view = view;
  // Attached by applyTabBounds while on screen, like site views.
  view.setBounds(initialPageViewBounds(tab.win.browserBounds));
  // Not on screen until applyTabBounds attaches it (getVisible() == on screen for every page view).
  view.setVisible(false);
  const contents = view.webContents;
  bindContentsToWindow(contents, tab.win.window);
  const isCurrentContents = (): boolean => tab.view?.webContents === contents;
  contents.on("context-menu", (event, params) =>
    showTabContextMenu(contents, event, params),
  );
  contents.on("before-mouse-event", (_event, mouseEvent) => {
    if (isActiveTab(tab) && isCurrentContents())
      handleBrowserPageMouseEvent(mouseEvent, tab.win.window);
  });
  contents.on("before-input-event", (event, inputEvent) => {
    if (
      inputEvent.type !== "keyDown" ||
      (!inputEvent.control && !inputEvent.meta)
    )
      return;
    // Cmd/Ctrl+S saves here (and only here), so the page and the app menu never both fire.
    // Cmd/Ctrl+Shift+S falls through to the screenshot shortcut.
    if (
      inputEvent.key.toLowerCase() === "s" &&
      !inputEvent.alt &&
      !inputEvent.shift
    ) {
      event.preventDefault();
      if (!inputEvent.isAutoRepeat) sendPdfEditorCommand(contents, "save");
      return;
    }
    if (handleBrowserShortcutInput(inputEvent, tab.id)) event.preventDefault();
  });
  // Links inside the PDF open as ordinary tabs; the editor page itself never navigates. The
  // document's own URL is the navigation source (a local PDF's relative links stay local).
  contents.setWindowOpenHandler((details) => {
    const sourceUrl = tab.pdfEditor?.sourceUrl ?? contents.getURL();
    const disposition = pageNavigationDisposition(sourceUrl, details.url);
    if (disposition === "external") {
      if (pageExternalAllowed(sourceUrl, details.url))
        openExternalProtocol(canonicalExternalUrl(details.url));
      return { action: "deny" };
    }
    const target =
      disposition === "allow"
        ? resolveNavigationTarget(details.url, selectedSearchEngine)
        : null;
    if (target && isNavigableUrl(target)) {
      const activate = details.disposition !== "background-tab";
      const id = createTab(
        target,
        selectedSearchEngine,
        activate,
        false,
        false,
        false,
        undefined,
        activate ? undefined : backgroundInsertAt(tab.win),
        tab.isPrivate,
        false,
        tab.win,
      );
      if (id) persistOpenTabs();
    }
    return { action: "deny" };
  });
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event, url) => {
    if (!isPdfEditorUrl(url)) event.preventDefault();
  });
  contents.on("did-start-loading", () => {
    if (!isCurrentContents()) return;
    tab.error = null;
    publishState(tab.win);
  });
  contents.on("did-stop-loading", () => {
    if (isCurrentContents()) publishState(tab.win);
  });
  contents.on("page-title-updated", () => {
    if (isCurrentContents()) publishState(tab.win);
  });
  contents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (!isCurrentContents() || !isMainFrame || errorCode === -3) return;
      tab.error = `${errorDescription} (${errorCode})`;
      publishState(tab.win);
    },
  );
  contents.on("render-process-gone", () => {
    // A crashed editor has lost its edits either way; don't nag on close.
    if (isCurrentContents() && tab.pdfEditor) tab.pdfEditor.dirty = false;
  });
  contents.on("destroyed", () => {
    if (!isCurrentContents()) return;
    removeDestroyedTab(tab);
  });
  return view;
}

/**
 * Swap a tab's view: the PDF editor in place of the page, or back. Navigation history is not kept,
 * except for a page-made PDF (`keepView`), whose page view is set aside on the editor state instead.
 */
function replaceTabView(
  tab: BrowserTab,
  editor: PdfEditorTabState | null,
  url: string,
  keepView = false,
): void {
  const kept = keepView ? tab.view : null;
  if (kept && editor) {
    cancelSleepTimer(tab);
    tab.restoreHistory = null;
    tab.view = null;
    if (!tab.win.window.isDestroyed())
      setPageViewOnScreen(tab.win.window, kept, false);
    editor.sourceView = kept;
  } else {
    disposeTabView(tab);
  }
  tab.pdfEditor = editor;
  tab.showingPdf = false;
  tab.error = null;
  tab.lastUrl = editor ? editor.sourceUrl : url;
  tab.pendingUrl = url;
  if (isActiveTab(tab)) {
    ensureTabLoaded(tab);
    applyTabBounds(tab.win);
    const contents = tab.view?.webContents;
    if (contents && !contents.isDestroyed()) contents.focus();
  }
  persistOpenTabs();
  publishState(tab.win);
}

/** Edit PDF: open the PDF the tab shows in the bundled pdf.js editor. */
export function openPdfEditor(id = getTab()?.id): boolean {
  const tab = id ? getTab(id) : undefined;
  const contents = tab?.view?.webContents;
  if (
    !tab ||
    tab.pdfEditor ||
    tab.extensionPageOrigin ||
    !contents ||
    contents.isDestroyed() ||
    !isShowingPdf(contents)
  )
    return false;
  const sourceUrl = contents.getURL();
  if (isInMemoryPdfSource(sourceUrl)) {
    replaceTabView(
      tab,
      { sourceUrl, name: inMemoryPdfName(contents.getTitle()), dirty: false },
      PDF_EDITOR_URL,
      true,
    );
    return true;
  }
  if (!isEditablePdfSource(sourceUrl)) return false;
  // Keep a web PDF's viewer behind the editor: the editor reads the bytes from it (signed-in and
  // one-shot links like Gmail attachments 401 on a refetch), and Back to viewer is instant.
  const isWeb = /^https?:/i.test(sourceUrl);
  replaceTabView(
    tab,
    { sourceUrl, name: pdfNameFromUrl(sourceUrl), dirty: false },
    PDF_EDITOR_URL,
    isWeb,
  );
  return true;
}

/** Back to viewer for a page-made PDF: put its original view back, as it was. */
function restoreStashedPdfSource(tab: BrowserTab): boolean {
  const stash = tab.pdfEditor?.sourceView;
  if (!stash || !tab.pdfEditor || stash.webContents.isDestroyed()) return false;
  tab.pdfEditor.sourceView = null;
  disposeTabView(tab);
  tab.pdfEditor = null;
  tab.view = stash;
  tab.showingPdf = isShowingPdf(stash.webContents);
  tab.error = null;
  tab.lastUrl = stash.webContents.getURL();
  tab.pendingUrl = "";
  applyTabBounds(tab.win);
  if (isActiveTab(tab) && !stash.webContents.isDestroyed())
    stash.webContents.focus();
  persistOpenTabs();
  publishState(tab.win);
  return true;
}

function allowLeavingPdfEditor(tab: BrowserTab, action: string): boolean {
  if (!tab.pdfEditor?.dirty) return true;
  return confirmDiscardPdfEdits(tab.win.window, tab.pdfEditor.name, action);
}

/** Back to viewer: reload the original PDF in the built-in viewer (asks first if there are unsaved edits). */
export function closePdfEditor(id = getTab()?.id): boolean {
  const tab = id ? getTab(id) : undefined;
  if (!tab?.pdfEditor) return false;
  if (!allowLeavingPdfEditor(tab, "Discard Changes")) return false;
  if (restoreStashedPdfSource(tab)) return true;
  replaceTabView(tab, null, tab.pdfEditor.sourceUrl);
  return true;
}

/** App menu / toolbar: Edit PDF on a PDF, Back to Viewer in the editor. */
export function togglePdfEditor(): boolean {
  const tab = getTab();
  if (!tab) return false;
  return tab.pdfEditor ? closePdfEditor(tab.id) : openPdfEditor(tab.id);
}

/** App menu Save while the editor is the active tab. */
export function savePdfEditor(): boolean {
  const contents = getTab()?.pdfEditor ? getTab()?.view?.webContents : null;
  if (!contents || contents.isDestroyed()) return false;
  sendPdfEditorCommand(contents, "save");
  return true;
}

function hasUnsavedPdfEdits(w: BrowserWindowState): BrowserTab[] {
  return w.tabs.filter((tab) => tab.pdfEditor?.dirty);
}

function pdfEditorTabFor(contents: WebContents): BrowserTab | undefined {
  const tab = tabForContents(contents);
  return tab?.pdfEditor ? tab : undefined;
}

function tabForPage(contents: WebContents): BrowserTab | undefined {
  return tabForContents(contents);
}

attachReaderHost({
  activePage: () => getActiveTabWebContents(),
  isPrivate: (page) => tabForPage(page)?.isPrivate ?? false,
  changed: (page) => {
    const tab = tabForPage(page);
    if (!tab) return;
    applyTabBounds(tab.win);
    if (isActiveTab(tab)) publishState(tab.win);
  },
  handleShortcut: (page, input) => {
    const tab = tabForPage(page);
    return tab ? handleBrowserShortcutInput(input, tab.id) : false;
  },
  openInNewTab: (page, url, background) => {
    const tab = tabForPage(page);
    const isPrivate = tab?.isPrivate ?? false;
    if (background) openBackgroundTab(url, isPrivate, tab?.win);
    else if (
      createTab(
        url,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        isPrivate,
        false,
        tab?.win ?? currentWindowState(),
      )
    )
      persistOpenTabs();
  },
  notify: (message) => {
    const w = currentWindowState();
    if (w) flashLinkStatus(message, w.browserBounds, 2400, w.window);
  },
  window: (page) =>
    (page ? tabForPage(page)?.win.window : currentWindowState()?.window) ??
    null,
});

attachPdfEditor({
  documentFor: (contents) => {
    const tab = pdfEditorTabFor(contents);
    if (!tab?.pdfEditor) return null;
    return {
      sourceUrl: tab.pdfEditor.sourceUrl,
      name: tab.pdfEditor.name,
      isPrivate: tab.isPrivate,
      sourceSession: pageSessionForTab(tab),
      sourceContents: tab.pdfEditor.sourceView?.webContents ?? null,
    };
  },
  setDirty: (contents, dirty) => {
    const tab = pdfEditorTabFor(contents);
    if (!tab?.pdfEditor || tab.pdfEditor.dirty === dirty) return;
    tab.pdfEditor.dirty = dirty;
    publishState(tab.win);
  },
  backToViewer: (contents) => {
    const tab = pdfEditorTabFor(contents);
    if (tab) closePdfEditor(tab.id);
  },
  window: () => currentWindowState()?.window ?? null,
});

function glanceSourceTab(source: GlanceSource): BrowserTab | undefined {
  const tab = findTab(source.tabId);
  return tab && tab.view?.webContents === source.contents ? tab : undefined;
}

/**
 * Glance (glance-entry.ts / glance.ts): a link peeked at over a tab. The glance page runs in the
 * tab's session with a tab's webPreferences, so Open as Tab can hand its webContents to a new tab
 * as is (no reload, back/forward kept), the way blob: tabs adopt Chromium's contents.
 */
setGlanceHost({
  sourceFor: (contents) => {
    const tab = tabForContents(contents);
    if (
      !tab ||
      tab.extensionPageOrigin ||
      tab.pdfEditor ||
      tab.win.mini ||
      !isLiveWindow(tab.win) ||
      contents.isDestroyed()
    )
      return null;
    return {
      tabId: tab.id,
      window: tab.win.window,
      contents,
      isPrivate: tab.isPrivate,
    };
  },
  pageWebPreferences: (source) => {
    const tab = glanceSourceTab(source);
    if (!tab) throw new Error("Glance source tab is gone");
    return tabWebPreferences(tab, false);
  },
  adoptAsTab: (source, pageView, url, activate) => {
    const opener = findTab(source.tabId);
    const w = opener?.win ?? windowStateFor(source.window);
    if (!isLiveWindow(w) || pageView.webContents.isDestroyed()) return null;
    const at = opener ? w.tabs.indexOf(opener) : -1;
    const id = createTab(
      undefined,
      selectedSearchEngine,
      activate,
      true,
      false,
      false,
      undefined,
      at >= 0 ? at + 1 : undefined,
      source.isPrivate,
      false,
      w,
      opener?.spaceId,
    );
    const tab = id ? findTab(id) : undefined;
    if (!tab) return null;
    tab.lastUrl = url;
    tab.pendingUrl = "";
    tab.faviconUrl = /^https?:\/\//i.test(url)
      ? getCachedBrowserSiteFavicon(url)
      : null;
    tab.faviconSource = null;
    if (opener?.groupId) tab.groupId = opener.groupId;
    const view = createTabView(tab, { view: pageView });
    if (!view) {
      closeBrowserTab(tab.id, false);
      return null;
    }
    if (isActiveTab(tab)) tab.inactiveSince = null;
    applySavedZoom(tab, url);
    applyTabBounds(tab.win);
    if (isActiveTab(tab)) view.webContents.focus();
    else scheduleTabSleep(tab);
    refreshTabFavicon(tab);
    persistOpenTabs();
    publishTabs(tab.win);
    publishState(tab.win);
    return tab.id;
  },
  openInSplitView: (tabId) => openBrowserTabInSplitView(tabId),
  canSplit: (source) => canSplitTab(findTab(source.tabId)),
  openTab: (source, url, activate) => {
    const w = findTab(source.tabId)?.win ?? windowStateFor(source.window);
    if (!activate) return openBackgroundTab(url, source.isPrivate, w);
    if (
      createTab(
        url,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        source.isPrivate,
        false,
        w,
      )
    )
      persistOpenTabs();
  },
  searchEngine: () => selectedSearchEngine,
  focusSource: (source) => {
    const tab = glanceSourceTab(source);
    const contents = tab?.view?.webContents;
    if (!tab || !contents || contents.isDestroyed() || !isTabOnScreen(tab))
      return;
    (readerViewFor(contents)?.webContents ?? contents).focus();
  },
  handleShortcut: (source, input) =>
    handleBrowserShortcutInput(input, findTab(source.tabId)?.id ?? null),
  isActiveTab: (window, tabId) => {
    const tab = findTab(tabId);
    return Boolean(tab && tab.win.window === window && isTabOnScreen(tab));
  },
  bindToWindow: (contents, window) => bindContentsToWindow(contents, window),
});

/** The tab's back history as an omnibox prerender copies it (null on the New Tab / Settings tab). */
function tabHistoryForPrerender(tab: BrowserTab): PrerenderTabHistory | null {
  const contents = tab.view?.webContents;
  if (!contents || contents.isDestroyed()) return null;
  return {
    entries: contents.navigationHistory.getAllEntries(),
    index: contents.navigationHistory.getActiveIndex(),
  };
}

/** Only a site tab showing its page, or the New Tab / Settings tab, can take a swapped-in page. */
function canTakePrerender(tab: BrowserTab): boolean {
  if (
    tab.pdfEditor ||
    tab.extensionPageOrigin ||
    tab.win.mini ||
    !isLiveWindow(tab.win)
  )
    return false;
  if (tab.view) return !tab.view.webContents.isDestroyed();
  return (
    tab.lastUrl === SURFFISH_QUICK_LINKS_URL ||
    tab.lastUrl === SURFFISH_SETTINGS_URL
  );
}

/**
 * Enter on a prerendered address: the hidden view becomes the tab's page (like a promoted Glance),
 * the old page closes. Its load already happened unobserved, so the tab state a load would have set
 * (URL, favicon, history visit, zoom, volume) is set here. Keeps the old page's mute.
 */
function adoptPrerenderedView(
  tab: BrowserTab,
  view: WebContentsView,
  prewake = false,
): boolean {
  const contents = view.webContents;
  if (
    contents.isDestroyed() ||
    !isLiveWindow(tab.win) ||
    !(prewake
      ? !tab.view && !tab.pdfEditor && !tab.extensionPageOrigin && !tab.win.mini
      : canTakePrerender(tab))
  ) {
    if (!contents.isDestroyed()) contents.close();
    return false;
  }
  const old = tab.view?.webContents;
  const muted = Boolean(old && !old.isDestroyed() && old.isAudioMuted());
  const url = contents.getURL();
  settingsTabTargets.delete(tab);
  // Drops the old page (its destroyed event no longer belongs to the tab); nothing paints until
  // the new view is attached below, in the same task.
  disposeTabView(tab);
  tab.pendingUrl = "";
  tab.lastUrl = url;
  tab.error = null;
  tab.showingPdf = false;
  tab.closeIfOnlyDownload = false;
  tab.downloadStartedForCurrentLoad = false;
  tab.faviconUrl = /^https?:\/\//i.test(url)
    ? getCachedBrowserSiteFavicon(url)
    : null;
  tab.faviconSource = null;
  tab.faviconRevision += 1;
  if (!createTabView(tab, { view })) {
    if (!contents.isDestroyed()) contents.close();
    return false;
  }
  if (muted) contents.setAudioMuted(true);
  else if (prewake) contents.setAudioMuted(false);
  tab.sleep = null;
  if (isActiveTab(tab)) tab.inactiveSince = null;
  applySavedZoom(tab, url);
  applyTabVolumeForUrl(tab, url);
  applyTabBounds(tab.win);
  if (isActiveTab(tab)) contents.focus();
  if (!tab.isPrivate && /^https?:\/\//i.test(url)) {
    recordBrowsingVisit(url, pageTitle(tab));
    notifyHistoryChanged();
  }
  refreshTabFavicon(tab);
  persistOpenTabs();
  publishTabs(tab.win);
  publishState(tab.win);
  return true;
}

setOmniboxPrerenderHost({
  activeTarget: () => {
    const tab = getTab();
    if (!tab || !isLiveWindow(tab.win)) return null;
    return {
      tabId: tab.id,
      window: tab.win.window,
      session: pageSessionForTab(tab),
      isPrivate: tab.isPrivate,
      eligible: canTakePrerender(tab),
      webPreferences: tabWebPreferences(tab, false),
      bounds: pageBoundsOf(tab),
      contents:
        tab.view && !tab.view.webContents.isDestroyed()
          ? tab.view.webContents
          : null,
      history: tabHistoryForPrerender(tab),
    };
  },
  bindToWindow: (contents, window) => bindContentsToWindow(contents, window),
});

// ---------------------------------------------------------------------------
// Mini windows (mini-window-entry.ts / mini-window.ts): each holds one tab's live page in a small
// always-on-top window (several can be open). Each window is a BrowserWindowState with `mini` set and no shell surfaces, holding exactly
// one tab, so the tab keeps every tab behaviour (events, history, crash handling, session saving)
// and, being its window's active tab, counts as on screen: never slept, discarded or archived.

/** Set while the mini window opens its own page (createTab otherwise sends mini tabs to a browser window). */
let creatingMiniTab = false;
/** The browser window each mini window tab came from (where Return to Browser puts it back). */
const miniTabHomes = new WeakMap<BrowserTab, BrowserWindowState>();
/** Where each mini window tab sat in its home window's sidebar (its neighbours), so it goes back there. */
const miniTabOrigins = new WeakMap<BrowserTab, MiniTabOrigin>();

/** The sidebar row under a screen point in `w` (its shell renderers), and which half of it. */
async function sidebarRowAt(
  w: BrowserWindowState,
  point: { x: number; y: number },
): Promise<SidebarRowHit | null> {
  if (w.window.isDestroyed()) return null;
  const content = w.window.getContentBounds();
  for (const contents of getWindowRenderers(w.window)) {
    // Where its view sits now (an overlay sidebar is its own view; its shell metrics can lag a slide).
    const view = w.window.contentView.children.find(
      (child) =>
        child instanceof WebContentsView && child.webContents === contents,
    );
    if (!view || !view.getVisible() || contents.isDestroyed()) continue;
    const offset = view.getBounds();
    const x = point.x - content.x - offset.x;
    const y = point.y - content.y - offset.y;
    try {
      const hit = (await contents.executeJavaScript(
        `(() => { const el = document.elementFromPoint(${x}, ${y}); const row = el && el.closest('[data-browser-tab-id]'); if (!row) return null; const r = row.getBoundingClientRect(); return { id: String(row.dataset.browserTabId), after: ${y} > r.top + r.height / 2 } })()`,
        false,
      )) as unknown;
      if (
        hit &&
        typeof hit === "object" &&
        typeof (hit as SidebarRowHit).id === "string"
      )
        return {
          id: (hit as SidebarRowHit).id,
          after: (hit as SidebarRowHit).after === true,
        };
    } catch {
      // Renderer busy or gone: no row.
    }
  }
  return null;
}

/** Show or clear a drop line in `window`'s sidebar: before `beforeId` (null: at the end), or none (`active` false). */
function sendSidebarDropHint(
  window: BaseWindow | null,
  hint: { beforeId: string | null } | null,
): void {
  for (const w of windowStates) {
    if (w.mini || !isLiveWindow(w)) continue;
    try {
      sendToWindowRenderers(
        w.window,
        "browser:tabs:external-drop",
        w.window === window ? hint : null,
      );
    } catch {
      /* closing */
    }
  }
}

/** A mini window's tab (`tabId`, else its active one). */
function miniTabOf(
  mini: BrowserWindowState | undefined,
  tabId?: string,
): BrowserTab | undefined {
  if (!mini) return undefined;
  return tabId ? mini.tabs.find((tab) => tab.id === tabId) : activeTabOf(mini);
}

/** Where tabs opened from the mini window go: its home window, the last focused one, any normal one, or a new one. */
function browserTargetForMini(
  mini: BrowserWindowState | undefined,
): BrowserWindowState | undefined {
  const home = mini?.miniHome;
  const focused = windowStateFor(lastFocusedBrowserWindow());
  const candidate =
    (isLiveWindow(focused) && !focused.mini ? focused : undefined) ??
    (home && isLiveWindow(home) ? home : undefined) ??
    windowStates.find((w) => !w.mini && !w.isPrivate && isLiveWindow(w)) ??
    windowStates.find((w) => !w.mini && isLiveWindow(w));
  if (candidate) return candidate;
  const created = browserWindowFactory?.({});
  return created ? windowStateFor(created) : undefined;
}

/** The window a new tab lands in: the mini window holds one tab, so opens from it go to a normal window. */
function tabTargetWindow(
  targetWindow: BrowserWindowState | undefined,
): BrowserWindowState | undefined {
  return targetWindow?.mini === true && !creatingMiniTab
    ? browserTargetForMini(targetWindow)
    : targetWindow;
}

function miniStateFor(window: BaseWindow): BrowserWindowState | undefined {
  const w = windowStateFor(window);
  return w?.mini ? w : undefined;
}

/** Page commands pressed in (or sent to) the mini window's tab. False: not a page command, run it as usual. */
function runMiniTabCommand(tab: BrowserTab, command: TabCommand): boolean {
  const contents = tab.view?.webContents;
  const live = contents && !contents.isDestroyed() ? contents : null;
  switch (command) {
    case "miniWindow":
      // This tab goes back; any other mini windows (and the rest of its collection) stay out.
      returnMiniWindowToBrowser({ tabId: tab.id });
      return true;
    case "close":
      closeBrowserTab(tab.id);
      return true;
    case "reload":
    case "hardReload":
      reloadBrowserTab(tab.id, command === "hardReload");
      return true;
    case "back":
      if (live?.navigationHistory.canGoBack()) live.navigationHistory.goBack();
      return true;
    case "forward":
      if (live?.navigationHistory.canGoForward())
        live.navigationHistory.goForward();
      return true;
    case "zoomIn":
    case "zoomOut":
    case "zoomReset":
      zoomTab(
        tab,
        command === "zoomIn" ? "in" : command === "zoomOut" ? "out" : "reset",
      );
      return true;
    case "copyLink":
    case "copyCleanLink":
    case "bookmark":
    case "readingList":
      return false;
    default:
      // Window-level commands (find, split, history, tab cycling…) belong to the browser window.
      return true;
  }
}

/** The sidebar row's speaker state (shared/tab-audio.ts): audible with a short hold, and heard since load. */
function tabAudioSummary(tab: BrowserTab): {
  audible: boolean;
  audioHeard?: true;
} {
  const { audible, heard } = tabAudioState(tab.view?.webContents);
  return { audible, ...(heard ? { audioHeard: true as const } : {}) };
}

/** The mini header's / strip chip's speaker: the same states as the sidebar row (shared/tab-audio.ts). */
function miniTabAudio(tab: BrowserTab): MiniWindowTabAudio {
  const contents = tab.view?.webContents;
  const live = contents && !contents.isDestroyed() ? contents : null;
  const muted = live ? live.isAudioMuted() : false;
  const { audible, heard } = tabAudioState(live);
  return {
    audio: tabAudioIndicator({ audible, muted, heard, volume: tab.volume }),
    muted,
    volume: tab.volume,
  };
}

/** Make `win` the mini window's BrowserWindowState (no tabs yet). */
function attachMiniWindowState(win: BaseWindow): BrowserWindowState {
  const existing = windowStateFor(win);
  if (existing) return existing;
  const w: BrowserWindowState = {
    window: win,
    tabs: [],
    activeTabId: null,
    browserBounds: { x: 0, y: 0, width: 0, height: 0 },
    findState: { tabId: null, open: false, text: "", result: null },
    confirmingWindowClose: false,
    isPrivate: false,
    splits: [],
    recentTabIds: [],
    activeSpaceId: DEFAULT_SPACE_ID,
    spaceActiveTabs: new Map(),
    groups: [],
    mini: true,
    miniHome: null,
  };
  windowStates.push(w);
  win.on("closed", () => {
    const index = windowStates.indexOf(w);
    if (index < 0) return;
    windowStates.splice(index, 1);
    const closingTabs = [...w.tabs];
    w.tabs.length = 0;
    w.activeTabId = null;
    w.miniHome = null;
    for (const tab of closingTabs) {
      cancelSleepTimer(tab);
      disposeStashedPdfSource(tab);
      forgetTabPicture(tab.id);
      const view = tab.view;
      tab.view = null;
      if (view) {
        detachNetworkInspector(view.webContents);
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
    }
    if (
      closingTabs.some((tab) => tab.isPrivate) &&
      !allTabs().some((tab) => tab.isPrivate)
    )
      endPrivateSession();
    persistOpenTabs();
  });
  return w;
}

/** Can this tab go into the mini window? Loaded or sleeping web pages; not New Tab, the PDF editor or extension pages. */
function canPopOutTab(tab: BrowserTab | undefined): tab is BrowserTab {
  return Boolean(
    tab &&
    !tab.win.mini &&
    !tab.pdfEditor &&
    !tab.extensionPageOrigin &&
    canPopOutUrl(currentUrl(tab)),
  );
}

/** Is `id` (default: the current window's active tab) a tab that can pop out to the mini window? */
export function canPopOutBrowserTab(id?: string | null): boolean {
  return canPopOutTab(getTab(id ?? undefined));
}

/** The current browser window's active tab (palette commands that take "this tab"). */
export function getBrowserActiveTabId(): string | null {
  return getTab()?.id ?? null;
}

/** Any mini window open (with its tab)? */
export function hasMiniWindows(): boolean {
  return windowStates.some(
    (candidate) =>
      candidate.mini &&
      isLiveWindow(candidate) &&
      candidate.activeTabId !== null,
  );
}

setMiniWindowHost({
  attachWindow: (win) => {
    attachMiniWindowState(win);
  },
  activeTabId: () => getTab()?.id ?? null,
  canPopOut: (tabId) => canPopOutTab(findTab(tabId)),
  adoptTab: (tabId, win, beforeId = null) => {
    const tab = findTab(tabId);
    const mini = miniStateFor(win);
    if (!tab || !isLiveWindow(mini) || tab.win === mini) return false;
    const fromMini = tab.win.mini;
    // From a browser window: web pages only. From another mini window (merge / drag between collections): any of its tabs.
    if (!fromMini && !canPopOutTab(tab)) return false;
    // A collection is all private or all normal (a private page never shares a window with normal ones).
    if (mini.tabs.length > 0 && mini.isPrivate !== tab.isPrivate) return false;
    const from = tab.win;
    if (mini.tabs.length === 0) {
      mini.isPrivate = tab.isPrivate;
      mini.miniHome = fromMini
        ? (miniTabHomes.get(tab) ?? from.miniHome)
        : from;
    }
    if (!fromMini) {
      miniTabHomes.set(tab, from);
      const origin = miniTabOrigin(
        from.tabs.map((candidate) => candidate.id),
        tab.id,
      );
      if (origin) miniTabOrigins.set(tab, origin);
    }
    mini.activeSpaceId = tab.spaceId;
    // The window keeps a tab: popping out its last one leaves a New Tab behind (in the same Space).
    if (!fromMini && from.tabs.length === 1)
      createTab(
        undefined,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        false,
        false,
        from,
        tab.spaceId,
      );
    detachTabFromWindow(tab);
    // Its group stays behind; the mini window has none.
    tab.groupId = null;
    adoptTabIntoWindow(
      tab,
      mini,
      beforeId && mini.tabs.some((candidate) => candidate.id === beforeId)
        ? beforeId
        : null,
    );
    activateTabInternal(tab.id);
    persistOpenTabs();
    publishState(from);
    publishState(mini);
    return true;
  },
  tabs: (win) => {
    const mini = miniStateFor(win);
    if (!mini) return [];
    return mini.tabs.map((tab) => ({
      tabId: tab.id,
      title: pageTitle(tab),
      url: currentUrl(tab),
      faviconUrl: tab.faviconUrl,
      active: tab.id === mini.activeTabId,
      playing: tabAudioState(tab.view?.webContents).audible,
      ...miniTabAudio(tab),
    }));
  },
  activateTab: (win, tabId) => {
    const tab = miniTabOf(miniStateFor(win), tabId);
    if (!tab) return false;
    if (tab.win.activeTabId !== tab.id) activateTabInternal(tab.id);
    publishState(tab.win);
    return true;
  },
  openUrl: (url, win) => {
    const mini = miniStateFor(win);
    if (!isLiveWindow(mini) || mini.tabs.length > 0) return null;
    mini.isPrivate = false;
    mini.miniHome = windowStateFor(lastFocusedBrowserWindow()) ?? null;
    mini.activeSpaceId = DEFAULT_SPACE_ID;
    creatingMiniTab = true;
    try {
      // The normal profile session (Default Space): signed-in sites stay signed in.
      const id = createTab(
        url,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        false,
        false,
        mini,
        DEFAULT_SPACE_ID,
      );
      if (id) persistOpenTabs();
      return id;
    } finally {
      creatingMiniTab = false;
    }
  },
  newTab: (win, like = null) => {
    const mini = miniStateFor(win);
    if (!isLiveWindow(mini)) return null;
    if (mini.tabs.length === 0) {
      // A window of its own (grouping 'stack' / 'separate'): private, home and Space like the one + was pressed in.
      const source = like ? miniStateFor(like) : undefined;
      mini.isPrivate = source?.isPrivate ?? false;
      mini.miniHome =
        source?.miniHome ?? windowStateFor(lastFocusedBrowserWindow()) ?? null;
      mini.activeSpaceId = source?.activeSpaceId ?? DEFAULT_SPACE_ID;
    }
    creatingMiniTab = true;
    try {
      // The New Tab is the browser's own (no page view): returned to a browser window it is a New Tab there.
      const id = createTab(
        SURFFISH_QUICK_LINKS_URL,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        mini.isPrivate,
        false,
        mini,
        mini.activeSpaceId,
      );
      const tab = findTab(id ?? undefined);
      if (tab && mini.miniHome) miniTabHomes.set(tab, mini.miniHome);
      if (id) {
        persistOpenTabs();
        publishState(mini);
      }
      return id;
    } finally {
      creatingMiniTab = false;
    }
  },
  navigate: async (win, input) => {
    const tab = activeTabOf(miniStateFor(win));
    if (!tab) return { ok: false };
    const result = await navigateTabTo(tab, input, selectedSearchEngine);
    return { ok: result.ok };
  },
  omniboxSources: (win) => {
    const mini = miniStateFor(win);
    const home =
      mini?.miniHome && isLiveWindow(mini.miniHome)
        ? mini.miniHome
        : windowStateFor(lastFocusedBrowserWindow());
    // Like the toolbar of the window it belongs to: that window's tabs (a normal mini window never lists private ones).
    const tabs = (home && !home.mini ? home.tabs : [])
      .filter((tab) => mini?.isPrivate || !tab.isPrivate)
      .map((tab) => ({ title: pageTitle(tab), url: currentUrl(tab) }));
    const bookmarks = getBookmarksSnapshot().nodes.flatMap((node) =>
      node.type === "bookmark" && node.url
        ? [{ title: node.title, url: node.url }]
        : [],
    );
    return {
      tabs,
      history: getBrowsingHistory(),
      bookmarks,
      engines: getCustomSearchEngines(),
    };
  },
  removeHistory: (url) => {
    const removed = removeBrowsingHistoryUrl(url);
    if (removed > 0) sendToMainWindowRenderers("browser:history-changed");
    return removed;
  },
  newTabSites: () => {
    // The New Tab page's lists (Browser.tsx): its own pinned sites, then frequently visited.
    const pinnedSites = getBrowserNewTabPinnedSites();
    const sites: QuickLinkSite[] = [
      ...buildFavouriteQuickLinks(pinnedSites),
      ...(getBrowserNewTabPreferences().showFrequentSites === false
        ? []
        : buildFrequentSites(getBrowsingHistory(), pinnedSites)),
    ];
    const icons = getBrowserSiteFaviconCache(sites.map((site) => site.origin));
    return sites.map((site) => ({
      ...site,
      faviconUrl: icons[site.origin] ?? site.faviconUrl,
    }));
  },
  newTabPreferences: () => getBrowserNewTabPreferences(),
  newTabBackground: () => newTabBackgroundOnOpen(),
  returnTab: (win, tabId) => {
    const mini = miniStateFor(win);
    const tab = miniTabOf(mini, tabId);
    if (!mini || !tab) return false;
    const home = miniTabHomes.get(tab) ?? mini.miniHome;
    const target =
      (home && isLiveWindow(home) && canMoveTabTo(tab, home)
        ? home
        : undefined) ??
      (() => {
        const focused = windowStateFor(lastFocusedBrowserWindow());
        return isLiveWindow(focused) &&
          !focused.mini &&
          canMoveTabTo(tab, focused)
          ? focused
          : undefined;
      })() ??
      windowStates.find(
        (w) => !w.mini && isLiveWindow(w) && canMoveTabTo(tab, w),
      );
    if (target) {
      // Back where it popped out of (home only); moving its only tab out closes the mini window (detachTabFromWindow).
      const beforeId =
        target === home
          ? miniReturnBeforeId(
              miniTabOrigins.get(tab),
              target.tabs.map((candidate) => candidate.id),
            )
          : null;
      return moveBrowserTabToWindow(tab.id, target.window, beforeId);
    }
    // No browser window left (macOS keeps running without one): a new window takes the tab over.
    const created = browserWindowFactory?.({
      private: home?.isPrivate === true && tab.isPrivate,
      adoptTabId: tab.id,
    });
    return Boolean(created && findTab(tab.id)?.win.window === created);
  },
  returnTabAt: async (win, tabId, window, point) => {
    const tab = miniTabOf(miniStateFor(win), tabId);
    const to = windowStateFor(window);
    if (!tab || !isLiveWindow(to) || to.mini || !canMoveTabTo(tab, to))
      return false;
    const ids = to.tabs.map((candidate) => candidate.id);
    const hit = await sidebarRowAt(to, point);
    // Off the sidebar (on the page): back where it came from in its home window, else the end.
    const beforeId = hit
      ? sidebarDropBeforeId(hit, ids, tab.id)
      : to === miniTabHomes.get(tab)
        ? miniReturnBeforeId(miniTabOrigins.get(tab), ids)
        : null;
    if (findTab(tab.id) !== tab || !tab.win.mini) return false;
    return moveBrowserTabToWindow(tab.id, to.window, beforeId);
  },
  dropHintAt: async (window, point, tabId) => {
    const to = window ? windowStateFor(window) : undefined;
    if (!window || !isLiveWindow(to) || to.mini)
      return sendSidebarDropHint(null, null);
    const hit = await sidebarRowAt(to, point);
    sendSidebarDropHint(window, {
      beforeId: hit
        ? sidebarDropBeforeId(
            hit,
            to.tabs.map((candidate) => candidate.id),
            tabId,
          )
        : null,
    });
  },
  clearDropHint: () => sendSidebarDropHint(null, null),
  browserWindows: () =>
    windowStates
      .filter(
        (w) =>
          !w.mini &&
          isLiveWindow(w) &&
          w.window.isVisible() &&
          !w.window.isMinimized(),
      )
      .map((w) => ({ window: w.window, bounds: w.window.getBounds() })),
  reorderTab: (win, tabId, index) => {
    const mini = miniStateFor(win);
    const tab = miniTabOf(mini, tabId);
    if (!mini || !tab) return false;
    const next = moveTabId(
      mini.tabs.map((candidate) => candidate.id),
      tabId,
      index,
    );
    if (next.every((id, at) => mini.tabs[at]?.id === id)) return false;
    mini.tabs.sort((a, b) => next.indexOf(a.id) - next.indexOf(b.id));
    persistOpenTabs();
    publishState(mini);
    return true;
  },
  closeTab: (win, tabId) => {
    const tab = miniTabOf(miniStateFor(win), tabId);
    if (tab) closeBrowserTab(tab.id, true);
    else if (!win.isDestroyed()) win.close();
  },
  setPageBounds: (win, bounds) => {
    const mini = miniStateFor(win);
    if (!mini) return;
    mini.browserBounds = { ...bounds };
    applyTabBounds(mini);
  },
  pageContents: (win) => {
    const contents = activeTabOf(miniStateFor(win))?.view?.webContents;
    return contents && !contents.isDestroyed() ? contents : null;
  },
  header: (win) => {
    const tab = activeTabOf(miniStateFor(win));
    if (!tab) return null;
    const contents = tab.view?.webContents;
    const live = contents && !contents.isDestroyed() ? contents : null;
    return {
      tabId: tab.id,
      title: pageTitle(tab),
      url: currentUrl(tab),
      faviconUrl: tab.faviconUrl,
      // The page itself loading (a navigation of its main frame), never just one of its frames: a chat
      // app's hidden iframes (auth refresh, analytics, a widget) reload on their own every few seconds,
      // and isLoading() counts those too. Each one put the accent loading line under the menu bar
      // popout's strip for the length of the frame's load, so an idle page made the strip flash.
      // (Chrome shows loading the same way: ShouldShowLoadingUI, which isLoadingMainFrame reads.)
      loading: live ? live.isLoadingMainFrame() : false,
      canGoBack: live ? live.navigationHistory.canGoBack() : false,
      private: tab.isPrivate,
      ...miniTabAudio(tab),
    };
  },
  setTabVolume: (win, tabId, volume) => {
    const tab = miniTabOf(miniStateFor(win), tabId);
    if (tab) setBrowserTabVolume(tab.id, volume);
  },
  setTabMuted: (win, tabId, muted) => {
    const tab = miniTabOf(miniStateFor(win), tabId);
    if (tab) setBrowserTabMuted(tab.id, muted);
  },
  handleShortcut: (win, input) => {
    const tab = activeTabOf(miniStateFor(win));
    return tab ? handleBrowserShortcutInput(input, tab.id) : false;
  },
  notify: (message) => flashBrowserStatus(message, 3500),
  browserTabs: () =>
    windowStates
      .filter((w) => !w.mini && !w.isPrivate && isLiveWindow(w))
      .flatMap((w) =>
        w.tabs
          .filter((tab) => !tab.isPrivate)
          .map((tab) => ({ tabId: tab.id, url: currentUrl(tab) })),
      ),
});

export interface ExtensionPageTabOptions {
  extensionUrl: string;
  preloadPath: string;
  owner: ExtensionPageOwner;
}

function createTab(
  input?: string,
  engine: SearchEngineId = selectedSearchEngine,
  activate = true,
  deferLoad = false,
  pauseAutoplayUntilVisited = false,
  pinned = false,
  extensionPage?: ExtensionPageTabOptions,
  insertAt?: number,
  isPrivate = false,
  allowLocalDocument = false,
  targetWindow: BrowserWindowState | undefined = currentWindowState(),
  spaceId?: string,
): string | null {
  // The mini window holds one tab: anything opened from it (links, context menu, popups as tabs)
  // goes to a normal window, which comes forward for a foreground tab.
  const w = tabTargetWindow(targetWindow);
  if (!isLiveWindow(w)) return null;
  if (w !== targetWindow && activate && !w.window.isDestroyed()) {
    w.window.show();
    w.window.focus();
  }
  const { tabs } = w;
  // Every page tab in a private window is private; with no address it opens the private New Tab.
  const makePrivate = (isPrivate || w.isPrivate) && !extensionPage;
  const requested =
    input ??
    (w.isPrivate && !extensionPage ? SURFFISH_QUICK_LINKS_URL : undefined);
  const target =
    extensionPage && requested
      ? requested
      : allowLocalDocument && requested && isLocalDocumentUrl(requested)
        ? requested
        : requested === SURFFISH_QUICK_LINKS_URL
          ? SURFFISH_QUICK_LINKS_URL
          : requested === SURFFISH_SETTINGS_URL && creatingSettingsTab
            ? SURFFISH_SETTINGS_URL
            : requested
              ? (resolveAddressInput(requested, engine) ??
                configuredStartPage(engine))
              : configuredStartPage(engine);
  const previous = activeTabOf(w);
  const shouldActivate = activate || w.activeTabId === null;
  const tab: BrowserTab = {
    id: randomUUID(),
    win: w,
    view: null,
    faviconUrl: getCachedBrowserSiteFavicon(target),
    faviconSource: null,
    faviconRevision: 0,
    error: null,
    downloadStartedForCurrentLoad: false,
    pauseAutoplayUntilVisited:
      !shouldActivate && pauseAutoplayUntilVisited && isYouTubeUrl(target),
    lastUrl: target,
    pendingUrl: target,
    pinned,
    inactiveSince: null,
    sleepTimer: null,
    sleep: null,
    pageScrollEdges: { ...UNKNOWN_PAGE_SCROLL_EDGES },
    pageScale: 1,
    extensionPageOrigin: extensionPage?.extensionUrl ?? null,
    extensionPreloadPath: extensionPage?.preloadPath ?? null,
    extensionPageOwner: extensionPage?.owner ?? null,
    isPrivate: makePrivate,
    showingPdf: false,
    pdfEditor: null,
    restoreHistory: null,
    // Extension pages need the profile session (that's where extensions load), so they stay in Default.
    spaceId: extensionPage
      ? DEFAULT_SPACE_ID
      : resolveSpaceId(getSpacesSettings(), spaceId ?? w.activeSpaceId),
    groupId: null,
    volume: 1,
    volumeOrigin: null,
    savedTitle: null,
  };
  // Insert in place (e.g. reopening a closed tab) so the renderer never sees an interim order.
  if (insertAt !== undefined && insertAt >= 0 && insertAt < tabs.length)
    tabs.splice(insertAt, 0, tab);
  else tabs.push(tab);
  if (shouldActivate) {
    // The outgoing tab's picture, while it is still on screen (overview thumbnail + wake snapshot).
    // A page still loading has nothing worth showing yet (and may not answer a capture for a while).
    // Only for a page someone was looking at: opening tabs in a burst (restore, open all) pays nothing.
    if (
      previous &&
      previous.win === w &&
      isActiveTab(previous) &&
      previous.view &&
      !previous.view.webContents.isLoading() &&
      wasShownLongEnough(previous)
    )
      void captureTabThumbnail(previous, true);
    // The new tab replaces whatever was on screen (a split's panes go off screen together).
    const wasOnScreen = previous ? onScreenTabIds(w) : [];
    if (tab.spaceId !== w.activeSpaceId) {
      if (w.activeTabId) w.spaceActiveTabs.set(w.activeSpaceId, w.activeTabId);
      w.activeSpaceId = tab.spaceId;
      setImmediate(() => publishSpaces(w));
    }
    w.spaceActiveTabs.set(tab.spaceId, tab.id);
    w.activeTabId = tab.id;
    tabShownAt.set(tab, Date.now());
    w.recentTabIds = noteRecentTab(w.recentTabIds, tab.id);
    for (const goneId of wasOnScreen) {
      const gone = findTab(goneId);
      if (gone && gone !== tab && gone.win === w) markTabInactive(gone);
    }
    tab.inactiveSince = null;
  } else {
    tab.inactiveSince = Date.now();
  }
  if (!deferLoad) ensureTabLoaded(tab);
  applyTabBounds(w);
  if (!shouldActivate) scheduleTabSleep(tab);
  else tab.view?.webContents.focus();
  publishState(w);
  return tab.id;
}

/** What a new window starts with. */
export interface BrowserWindowInit {
  /** A private window: all of its tabs are private and it is never saved. */
  private?: boolean;
  /** Tabs to restore (a saved window from the session file). */
  session?: {
    urls: readonly string[];
    activeIndex: number;
    pinnedIndexes: readonly number[];
    splits?: readonly SavedSplit[];
    spaces?: SavedWindowSpaces | null;
    groups?: readonly SavedTabGroup[];
    histories?: ReadonlyArray<SavedTabHistory | null>;
    /** Each tab's title from the last run ("" for none), same order as `urls`. */
    titles?: readonly string[];
    scrolls?: ReadonlyArray<SavedTabScroll | null>;
  };
  /** Move this existing tab (no reload) into the new window instead of opening a New Tab. */
  adoptTabId?: string;
}

let macSwipeStarted = false;

export function attachBrowserView(
  win: BaseWindow,
  init: BrowserWindowInit = {},
): void {
  if (windowStateFor(win)) return;
  const w: BrowserWindowState = {
    window: win,
    tabs: [],
    activeTabId: null,
    browserBounds: { x: 0, y: 0, width: 0, height: 0 },
    findState: { tabId: null, open: false, text: "", result: null },
    confirmingWindowClose: false,
    isPrivate: init.private === true,
    splits: [],
    recentTabIds: [],
    // A new window opens on the Space you're in (private windows have no Spaces).
    activeSpaceId:
      init.private === true
        ? DEFAULT_SPACE_ID
        : resolveSpaceId(
            getSpacesSettings(),
            (windowStateFor(focusedBrowserWindow()) ?? currentWindowState())
              ?.activeSpaceId,
          ),
    spaceActiveTabs: new Map(),
    groups: [],
    mini: false,
    miniHome: null,
  };
  windowStates.push(w);
  tabSleepMinutes = getBrowserTabSleepMinutes();
  for (const contents of getWindowRenderers(win)) {
    contents.on("context-menu", (event, params) => {
      event.preventDefault();
      const x = Number.isFinite(params.x) ? Math.round(params.x) : 0;
      const y = Number.isFinite(params.y) ? Math.round(params.y) : 0;
      // A split entry's halves carry their own tab id (data-browser-pane-id) inside the row's.
      const script = `(() => { const el = document.elementFromPoint(${x}, ${y})?.closest('[data-browser-pane-id],[data-browser-tab-id]'); return el?.getAttribute('data-browser-pane-id') ?? el?.getAttribute('data-browser-tab-id') ?? null })()`;
      void contents
        .executeJavaScript(script, true)
        .then((id: unknown) => {
          if (typeof id === "string" && getTab(id)) {
            // Right-click on a tab of a multi-selection: the bulk menu (tab-selection.ts).
            if (!tabSelectionHooks?.showMenu(id, win))
              showBrowserTabContextMenu(id);
          } else showTabContextMenu(contents, event, params);
        })
        .catch(() => showTabContextMenu(contents, event, params));
    });
  }
  if (process.platform === "darwin") {
    win.on("swipe", (_event, direction) => {
      const contents = activeTabOf(w)?.view?.webContents;
      if (!contents) return;
      if (direction === "right" && contents.navigationHistory.canGoBack())
        contents.navigationHistory.goBack();
      else if (
        direction === "left" &&
        contents.navigationHistory.canGoForward()
      )
        contents.navigationHistory.goForward();
    });
  }
  const adopted = init.adoptTabId ? findTab(init.adoptTabId) : undefined;
  if (adopted && adopted.win !== w && canMoveTabTo(adopted, w)) {
    // A split pane brings its whole split along (tear-out / Move to New Window of a split entry).
    moveTabsWithSplit(adopted, w, null);
  } else if (init.session && !w.isPrivate) {
    const saved = init.session;
    const restoredAt = Date.now();
    const restoredIds: (string | null)[] = [];
    // Old sessions (and Spaces off) put everything in Default; deleted Spaces fold into Default too.
    const placement = placeRestoredTabs(
      getSpacesSettings(),
      saved.spaces,
      saved.urls.length,
    );
    w.activeSpaceId = placement.activeSpace;
    saved.urls.forEach((url, index) => {
      const id = createTab(
        url,
        selectedSearchEngine,
        false,
        true,
        false,
        saved.pinnedIndexes.includes(index),
        undefined,
        undefined,
        false,
        false,
        w,
        placement.tabSpaces[index],
      );
      restoredIds.push(id);
      // Keep "last used" across restarts so tab auto-archive counts real idle time, not time since launch.
      const tab = id ? getTab(id) : undefined;
      const scroll = saved.scrolls?.[index];
      if (tab && scroll)
        tabSleepScroll.set(tab, { url: currentUrl(tab), position: scroll });
      // Its title from the last run, so the sidebar shows it before (or without) the page loading.
      const savedTitle = saved.titles?.[index];
      if (tab && savedTitle)
        tab.savedTitle = { url: currentUrl(tab), title: savedTitle };
      if (tab)
        tab.inactiveSince = restoredTabInactiveSince(
          currentUrl(tab),
          restoredAt,
        );
      // Its back/forward list from the last run: the first load restores it (navigationHistory.restore),
      // so Back/Forward, the hold-Back menu and the page's scroll position all come back.
      const history = saved.histories?.[index];
      if (
        tab &&
        history &&
        history.entries[history.index]?.url === currentUrl(tab)
      )
        tab.restoreHistory = {
          entries: history.entries.map((entry) => ({ ...entry })),
          index: history.index,
        };
    });
    for (const split of saved.splits ?? []) {
      const ids = split.tabs.map((index) => restoredIds[index] ?? null);
      if (
        ids.some(
          (id) =>
            !id ||
            !findTab(id) ||
            findTab(id)?.pinned ||
            splitGroupOf(w.splits, id),
        )
      )
        continue;
      // A split's panes share a Space (an edited file could say otherwise).
      if (new Set(ids.map((id) => findTab(id)?.spaceId)).size !== 1) continue;
      const group = createSplitGroup(
        randomUUID(),
        ids as string[],
        split.sizes,
      );
      if (group) w.splits.push(group);
    }
    for (const savedGroup of saved.groups ?? []) {
      const group = createTabGroup(randomUUID(), w.groups, savedGroup);
      group.collapsed = savedGroup.collapsed;
      const members = savedGroup.tabs
        .map((index) => findTab(restoredIds[index]))
        .filter((tab): tab is BrowserTab => Boolean(tab));
      if (members.length === 0) continue;
      w.groups.push(group);
      for (const member of members) member.groupId = group.id;
    }
    keepTabGroupsTogether(w);
    for (const [spaceId, index] of Object.entries(
      saved.spaces?.spaceActiveTabs ?? {},
    )) {
      const id = restoredIds[index];
      if (id && findTab(id)?.spaceId === spaceId)
        w.spaceActiveTabs.set(spaceId, id);
    }
    // Creating the first tab showed its Space; the window goes back to the saved one.
    w.activeSpaceId = placement.activeSpace;
    const savedActive = findTab(restoredIds[saved.activeIndex]);
    w.activeTabId =
      (savedActive?.spaceId === w.activeSpaceId ? savedActive.id : null) ??
      w.spaceActiveTabs.get(w.activeSpaceId) ??
      spaceTabsOf(w)[0]?.id ??
      null;
    // Nothing in the saved Space (all its tabs were dropped): show the first tab's Space instead.
    if (!w.activeTabId && w.tabs[0]) {
      w.activeSpaceId = w.tabs[0].spaceId;
      w.activeTabId = w.tabs[0].id;
    }
  }
  if (w.tabs.length === 0)
    createTab(
      undefined,
      selectedSearchEngine,
      true,
      false,
      false,
      false,
      undefined,
      undefined,
      false,
      false,
      w,
    );
  w.activeTabId ??= w.tabs[0]?.id ?? null;
  if (w.activeTabId)
    w.recentTabIds = noteRecentTab(w.recentTabIds, w.activeTabId);
  // A restored split on screen loads every pane, not just the focused one.
  for (const id of onScreenTabIds(w)) {
    const pane = findTab(id);
    if (pane) ensureTabLoaded(pane);
  }
  // Its saved picture covers the restored active tab until the page paints (wake-snapshot.ts).
  if (init.session && !w.isPrivate) presentRestoredTabPicture(w);
  const visibleAtStart = new Set(onScreenTabIds(w));
  const now = Date.now();
  for (const tab of w.tabs) {
    if (!visibleAtStart.has(tab.id)) {
      tab.inactiveSince ??= now;
      scheduleTabSleep(tab);
    } else {
      tab.inactiveSince = null;
    }
  }
  applyTabBounds(w);
  publishState(w);
  persistOpenTabs();
  if (process.platform === "darwin" && !macSwipeStarted) {
    // One native monitor serves every window; each gesture names the window it landed in.
    macSwipeStarted = startMacTrackpadSwipe(win, {
      onBegin: beginMacTrackpadSwipe,
      onProgress: reportMacTrackpadSwipeProgress,
      onEnd: finishMacTrackpadSwipe,
      onPinch: handleMacTrackpadPinch,
    });
  }
  attachTabOverview(win, {
    getItems: () => getTabOverviewItems(w),
    getPageBounds: () => ({ ...w.browserBounds }),
    activate: (id) => {
      activateBrowserTab(id);
    },
    closeTab: (id) => {
      closeBrowserTab(id);
    },
    newTab: () => {
      newBrowserTab(undefined, undefined, w);
    },
    focusPage: () => {
      const contents = activeTabOf(w)?.view?.webContents;
      if (contents && !contents.isDestroyed()) contents.focus();
      else focusVisibleShellPage(win);
    },
    handleShortcut: (input) =>
      runInWindow(win, () => handleBrowserShortcutInput(input)),
  });
  attachScreenshots(win, {
    getTarget: () => {
      const tab = activeTabOf(w);
      const contents = tab?.view?.webContents;
      if (!tab || !contents || contents.isDestroyed() || isLocalNewTab(tab))
        return null;
      return { contents, isPrivate: tab.isPrivate, url: currentUrl(tab) };
    },
    // In a split: the focused pane only.
    getPageBounds: () => {
      const tab = activeTabOf(w);
      return tab ? pageBoundsOf(tab) : { ...w.browserBounds };
    },
    focusPage: () => {
      const contents = activeTabOf(w)?.view?.webContents;
      if (contents && !contents.isDestroyed()) contents.focus();
      else focusVisibleShellPage(win);
    },
    flash: (message) => {
      const tab = activeTabOf(w);
      flashLinkStatus(
        message,
        tab ? pageBoundsOf(tab) : w.browserBounds,
        2000,
        win,
      );
    },
    handleShortcut: (input) =>
      runInWindow(win, () => handleBrowserShortcutInput(input)),
  });
  attachSplitSurface(w);
  // Window moves and resizes go into the saved session too (debounced; the write itself is deferred).
  let geometryTimer: ReturnType<typeof setTimeout> | null = null;
  const persistGeometry = (): void => {
    if (geometryTimer) clearTimeout(geometryTimer);
    geometryTimer = setTimeout(() => {
      geometryTimer = null;
      persistOpenTabs();
    }, 400);
  };
  for (const event of [
    "resize",
    "move",
    "maximize",
    "unmaximize",
    "enter-full-screen",
    "leave-full-screen",
  ] as const)
    win.on(event as "resize", persistGeometry);
  const setWindowOffScreen = (offScreen: boolean): void => {
    if (w.mini || offScreen === screenOffWindows.has(win)) return;
    if (offScreen) screenOffWindows.add(win);
    else screenOffWindows.delete(win);
    syncWindowScreenState(w, offScreen);
  };
  win.on("minimize", () => setWindowOffScreen(true));
  win.on("hide", () => setWindowOffScreen(true));
  win.on("restore", () => setWindowOffScreen(false));
  win.on("show", () => setWindowOffScreen(false));
  win.on("close", (event) => {
    if (geometryTimer) clearTimeout(geometryTimer);
    const unsaved = hasUnsavedPdfEdits(w);
    if (unsaved.length > 0) {
      const name =
        unsaved.length === 1
          ? unsaved[0]!.pdfEditor!.name
          : `${unsaved.length} PDFs`;
      if (!confirmDiscardPdfEdits(win, name, "Close Window")) {
        event.preventDefault();
        // A cancelled close also cancels a quit, so keep saving the session.
        sessionFrozen = false;
        return;
      }
      for (const tab of unsaved) tab.pdfEditor!.dirty = false;
    }
    persistOpenTabs();
  });
  win.on("closed", () => {
    const index = windowStates.indexOf(w);
    if (index < 0) return;
    if (
      activeMacTrackpadSwipe &&
      w.tabs.some(
        (tab) => tab.view?.webContents === activeMacTrackpadSwipe?.contents,
      )
    )
      cancelActiveMacTrackpadSwipe();
    detachTabOverview(win);
    detachScreenshots(win);
    destroyLinkStatus(win);
    windowStates.splice(index, 1);
    const closingTabs = [...w.tabs];
    w.tabs.length = 0;
    w.splits = [];
    w.activeTabId = null;
    for (const tab of closingTabs) {
      cancelSleepTimer(tab);
      disposeStashedPdfSource(tab);
      forgetTabPicture(tab.id);
      const view = tab.view;
      tab.view = null;
      if (view) {
        detachNetworkInspector(view.webContents);
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
    }
    if (windowStates.length === 0) {
      cancelActiveMacTrackpadSwipe();
      if (macSwipeStarted) stopMacTrackpadSwipe();
      macSwipeStarted = false;
      newTabThumbnail = null;
    }
    if (
      closingTabs.some((tab) => tab.isPrivate) &&
      !allTabs().some((tab) => tab.isPrivate)
    )
      endPrivateSession();
    // Drop the window from the saved session; the last window's tabs stay saved for the next launch.
    persistOpenTabs();
    noteWindowTitles();
  });
}

// ---------------------------------------------------------------------------
// Windows: labels for menus, and moving tabs between windows (the view moves, the page never reloads).

type BrowserWindowFactory = (
  init: BrowserWindowInit & {
    position?: { x: number; y: number };
    size?: { width: number; height: number };
  },
) => BaseWindow | null;
let browserWindowFactory: BrowserWindowFactory | null = null;

/** window.ts registers how to open a window, so tab moves can tear a tab out into one. */
export function setBrowserWindowFactory(
  factory: BrowserWindowFactory | null,
): void {
  browserWindowFactory = factory;
}

function pageTitleOfWindow(w: BrowserWindowState): string {
  const tab = activeTabOf(w);
  return tab ? pageTitle(tab) : "New Tab";
}

/** "Window 2 — Example Domain" (private windows say so). */
export function browserWindowLabel(window: BaseWindow): string {
  const w = windowStateFor(window);
  const number = browserWindowNumber(window);
  const title = w ? pageTitleOfWindow(w) : "Surffish";
  const short = title.length > 48 ? `${title.slice(0, 47)}…` : title;
  return `${w?.isPrivate ? "Private " : ""}Window ${number > 0 ? number : ""} — ${short}`.replace(
    "Window  —",
    "Window —",
  );
}

/** Private windows only take private tabs (a normal tab can't switch to the private session). */
function canMoveTabTo(tab: BrowserTab, w: BrowserWindowState): boolean {
  return !w.isPrivate || tab.isPrivate;
}

/** Take a tab out of its window without closing it. The window picks another tab, or closes when it was the last. */
function detachTabFromWindow(tab: BrowserTab): void {
  cancelTabPrewake(tab.id);
  const from = tab.win;
  const index = from.tabs.indexOf(tab);
  if (index < 0) return;
  const wasActive = from.activeTabId === tab.id;
  if (wasActive) {
    cancelActiveMacTrackpadSwipe();
    hideLinkStatus(false, from.window);
  }
  if (from.findState.tabId === tab.id) closeFindBar(false, from);
  const { groups, partners } = removeTabFromSplits(from.splits, tab.id);
  from.splits = groups;
  from.recentTabIds = from.recentTabIds.filter((id) => id !== tab.id);
  from.tabs.splice(index, 1);
  if (tab.view) {
    const reader = readerViewFor(tab.view.webContents);
    if (!from.window.isDestroyed()) {
      setPageViewOnScreen(from.window, tab.view, false);
      if (reader) setPageViewOnScreen(from.window, reader, false);
    }
    tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }
  if (wasActive) from.activeTabId = null;
  if (from.tabs.length === 0) {
    // Emptied by the move: close it once the move has finished.
    setImmediate(() => {
      if (!from.window.isDestroyed() && from.tabs.length === 0)
        from.window.close();
    });
    return;
  }
  if (wasActive) {
    // Stay in the Space: its next tab, or a fresh New Tab when the move emptied it. A mini window's
    // tabs can come from different Spaces: its neighbour in the strip takes over.
    const replacement =
      findTab(partners[0]) ??
      (from.mini
        ? from.tabs[Math.min(index, from.tabs.length - 1)]
        : neighbourInSpace(from.tabs, index, tab.spaceId));
    if (replacement) activateTabInternal(replacement.id);
    else
      createTab(
        undefined,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        false,
        false,
        from,
        tab.spaceId,
      );
  } else {
    applyTabBounds(from);
    publishState(from);
  }
}

/**
 * Move a tab into another window; a split pane takes its whole split along (same panes, sizes and
 * focused pane), so a split entry moves as one. Pages keep running: only the views move.
 */
function moveTabsWithSplit(
  tab: BrowserTab,
  to: BrowserWindowState,
  beforeId: string | null,
): void {
  const from = tab.win;
  const group = splitOf(tab);
  const members = group
    ? group.tabIds
        .map((id) => findTab(id))
        .filter(
          (member): member is BrowserTab =>
            member?.win === from && canMoveTabTo(member, to),
        )
    : [tab];
  // Activate only the pane that keeps focus: activating each pane in turn let the other pane's late
  // focus event (async on macOS) switch the active pane in the new window.
  const focusId = splitMoveFocusId(
    members.map((member) => member.id),
    from.activeTabId,
    tab.id,
  );
  if (group)
    from.splits = from.splits.filter((candidate) => candidate !== group);
  // Never drop in between another split's panes.
  const before = beforeId ? findTab(beforeId) : undefined;
  const beforeGroup = before ? splitOf(before) : undefined;
  const anchor = beforeGroup
    ? (to.tabs.find((candidate) => beforeGroup.tabIds.includes(candidate.id))
        ?.id ?? beforeId)
    : beforeId;
  for (const member of members) detachTabFromWindow(member);
  for (const member of members) adoptTabIntoWindow(member, to, anchor);
  if (group && members.length === group.tabIds.length) {
    const moved = createSplitGroup(group.id, group.tabIds, group.sizes);
    if (moved) to.splits.push(moved);
  }
  if (focusId) activateTabInternal(focusId);
}

/** Put a detached tab into `to`'s list without activating it (the caller activates the one to focus). */
function adoptTabIntoWindow(
  tab: BrowserTab,
  to: BrowserWindowState,
  beforeId: string | null,
): void {
  tab.win = to;
  const contents = tab.view?.webContents;
  if (contents && !contents.isDestroyed())
    bindContentsToWindow(contents, to.window);
  let at = beforeId
    ? to.tabs.findIndex((candidate) => candidate.id === beforeId)
    : -1;
  if (at < 0 || to.tabs[at]?.pinned !== tab.pinned) {
    // End of the tab's own group (pinned icons or the list).
    let last = -1;
    to.tabs.forEach((candidate, index) => {
      if (candidate.pinned === tab.pinned) last = index;
    });
    at = tab.pinned ? last + 1 : last < 0 ? to.tabs.length : last + 1;
  }
  to.tabs.splice(at, 0, tab);
  // Off screen until activated; activating the focused pane wakes every pane of its split again.
  if (tab.inactiveSince === null) markTabInactive(tab);
}

/** Move a tab (with its live page) into another open window, before `beforeId` or at the end. */
export function moveBrowserTabToWindow(
  id: string,
  target: BaseWindow,
  beforeId: string | null = null,
): boolean {
  const tab = findTab(id);
  const to = windowStateFor(target);
  if (!tab || !isLiveWindow(to) || to === tab.win || !canMoveTabTo(tab, to))
    return false;
  moveTabsWithSplit(tab, to, beforeId);
  persistOpenTabs();
  if (!to.window.isDestroyed()) {
    to.window.show();
    to.window.focus();
  }
  return true;
}

/** "Move to New Window" / tearing a tab out: a new window (of the same kind) that takes the tab over. */
export function moveBrowserTabToNewWindow(
  id: string,
  position?: { x: number; y: number },
): boolean {
  const tab = findTab(id);
  // Something has to stay behind: a window's only tab (or only split) can't tear out.
  if (
    !tab ||
    tab.win.tabs.length <= (splitOf(tab)?.tabIds.length ?? 1) ||
    !browserWindowFactory
  )
    return false;
  let size: { width: number; height: number } | undefined;
  try {
    const [width = 0, height = 0] = tab.win.window.getSize();
    if (width > 0 && height > 0) size = { width, height };
  } catch {
    // Use the default size.
  }
  const created = browserWindowFactory({
    private: tab.win.isPrivate,
    adoptTabId: id,
    position,
    size,
  });
  return Boolean(created && findTab(id)?.win.window === created);
}

/**
 * A sidebar drag ended outside the tab list. Over another window: move the tab there. Outside every
 * window: tear it out into a new window under the pointer. Back over its own window: nothing.
 */
export function dropBrowserTabOutside(id: string): boolean {
  const tab = findTab(id);
  if (!tab) return false;
  const point = screen.getCursorScreenPoint();
  const contains = (window: BaseWindow): boolean => {
    if (window.isDestroyed() || window.isMinimized()) return false;
    const bounds = window.getBounds();
    return (
      point.x >= bounds.x &&
      point.y >= bounds.y &&
      point.x < bounds.x + bounds.width &&
      point.y < bounds.y + bounds.height
    );
  };
  // Over a mini window (they float above every window): it joins that one at the strip slot under the pointer.
  if (canPopOutTab(tab) && dropBrowserTabOnMiniWindow(id, point)) return true;
  // Back over its own window: the left/right edge of the page area splits the page with the tab.
  if (contains(tab.win.window)) return dropTabOnPageEdge(tab, point);
  const target = windowStates.find(
    (w) =>
      w !== tab.win &&
      !w.mini &&
      isLiveWindow(w) &&
      contains(w.window) &&
      canMoveTabTo(tab, w),
  );
  if (target) return moveBrowserTabToWindow(id, target.window);
  if (
    windowStates.some(
      (w) => w !== tab.win && isLiveWindow(w) && contains(w.window),
    )
  )
    return false;
  return moveBrowserTabToNewWindow(id, {
    x: Math.round(point.x - 80),
    y: Math.round(point.y - 20),
  });
}

/** Window menu / palette: every window with its label, in creation order. */
export function listBrowserWindows(): {
  window: BaseWindow;
  label: string;
  private: boolean;
  focused: boolean;
}[] {
  const focused = focusedBrowserWindow();
  return windowStates
    .filter((w) => isLiveWindow(w) && !w.mini)
    .map((w) => ({
      window: w.window,
      label: browserWindowLabel(w.window),
      private: w.isPrivate,
      focused: w.window === focused,
    }));
}

export function getBrowserState(): BrowserState {
  return getState();
}

export function getBrowserTabs(): BrowserTabSummary[] {
  return getTabSummaries();
}

/** Diagnostics: every tab with its live web contents (null while it sleeps). */
export function getBrowserTabProcessEntries(): TabProcessEntry[] {
  const several = windowStates.filter((w) => !w.mini).length > 1;
  return allTabs().map((tab) => ({
    id: tab.id,
    // Task Manager names the mini window's tab as such.
    title: tab.win.mini ? `Mini Window: ${pageTitle(tab)}` : pageTitle(tab),
    url: currentUrl(tab),
    active: isActiveTab(tab),
    pdfEditor: tab.pdfEditor !== null,
    extensionPage: tab.extensionPageOrigin !== null,
    contents:
      tab.view && !tab.view.webContents.isDestroyed()
        ? tab.view.webContents
        : null,
    ...(several && !tab.win.mini
      ? { windowNumber: browserWindowNumber(tab.win.window) }
      : {}),
    ...(spacesEnabled() && !tab.win.isPrivate
      ? { spaceName: getSpace(tab.spaceId)?.name ?? "Default" }
      : {}),
  }));
}

export function getBrowserTabUrlByWebContentsId(
  webContentsId: number,
): string | null {
  const tab = allTabs().find(
    (candidate) => candidate.view?.webContents.id === webContentsId,
  );
  const contents = tab?.view?.webContents;
  return tab && contents && !contents.isDestroyed() ? currentUrl(tab) : null;
}

/** The tab (id and window) a page WebContents belongs to, for the ad blocker's per-tab counts. */
export function getBrowserTabRefByWebContentsId(
  webContentsId: number,
): { tabId: string; window: BaseWindow } | null {
  const tab = allTabs().find(
    (candidate) => candidate.view?.webContents.id === webContentsId,
  );
  return tab && isLiveWindow(tab.win)
    ? { tabId: tab.id, window: tab.win.window }
    : null;
}

export function markBrowserDownloadStarted(webContentsId: number): void {
  const tab = allTabs().find(
    (candidate) => candidate.view?.webContents.id === webContentsId,
  );
  if (!tab) return;
  tab.downloadStartedForCurrentLoad = true;
  // A page's target=_blank blob:/data: link that turned out to be a download: drop the empty tab
  // (nothing ever committed in it) and go back to the page, like Chrome.
  const contents = tab.view?.webContents;
  if (
    tab.closeIfOnlyDownload &&
    contents &&
    !contents.isDestroyed() &&
    contents.navigationHistory.length() <= 1
  ) {
    tab.closeIfOnlyDownload = false;
    const w = tab.win;
    const back =
      w.activeTabId === tab.id
        ? w.recentTabIds.find(
            (recent) => recent !== tab.id && findTab(recent)?.win === w,
          )
        : undefined;
    setImmediate(() => {
      if (!findTab(tab.id)) return;
      closeBrowserTab(tab.id, false);
      if (back && findTab(back)) activateTabInternal(back);
    });
    return;
  }
  if (tab.error !== null) {
    tab.error = null;
    publishState(tab.win);
  }
}

export interface ExperimentalExtensionFrameDetails {
  frameId: number;
  parentFrameId: number;
  processId: number;
  url: string;
}

/**
 * Read-only frame mapping for the explicitly enabled extension-host experiment.
 * This function is not connected to a renderer or called by the normal app path.
 */
export function getExperimentalExtensionFrames(
  electronTabId: number,
): ExperimentalExtensionFrameDetails[] | null {
  if (process.env.SURFFISH_EXPERIMENTAL_EXTENSION_HOST_BRIDGE !== "1")
    return null;
  if (!Number.isSafeInteger(electronTabId) || electronTabId < 0) return null;

  const tab = allTabs().find(
    (candidate) => candidate.view?.webContents.id === electronTabId,
  );
  const contents = tab?.view?.webContents;
  if (!contents || contents.isDestroyed()) return null;

  const mainFrame = contents.mainFrame;
  const frames = mainFrame.framesInSubtree.filter((frame) => !frame.detached);
  const frameNodeIds = new Set(frames.map((frame) => frame.frameTreeNodeId));
  if (
    !frames.some((frame) => frame.frameTreeNodeId === mainFrame.frameTreeNodeId)
  )
    return null;
  if (
    frames.some(
      (frame) =>
        frame.parent && !frameNodeIds.has(frame.parent.frameTreeNodeId),
    )
  )
    return null;

  const extensionFrameId = (frame: WebFrameMain): number =>
    frame.frameTreeNodeId === mainFrame.frameTreeNodeId
      ? 0
      : frame.frameTreeNodeId;

  if (frames.some((frame) => frame.parent && extensionFrameId(frame) <= 0))
    return null;
  return frames.map((frame) => ({
    frameId: extensionFrameId(frame),
    parentFrameId: frame.parent ? extensionFrameId(frame.parent) : -1,
    processId: frame.processId,
    url: frame.url,
  }));
}

/** Private tab: opens on the local New Tab (private variant) unless given a URL. */
export function newPrivateBrowserTab(input?: string): string | null {
  const w = currentWindowState();
  const id = createTab(
    input ?? SURFFISH_QUICK_LINKS_URL,
    selectedSearchEngine,
    true,
    false,
    false,
    false,
    undefined,
    undefined,
    true,
    false,
    w,
  );
  if (id && w) {
    // Publish the new tab before focusing its bar; otherwise the renderer can select the old tab's URL.
    broadcastQueue.flushNow();
    setImmediate(() => sendFocusAddressToVisibleRenderer(w.window));
  }
  return id;
}

/** Links from outside (the OS, update downloads) go to the current window, or the last normal one if that is private. */
function normalWindowState(): BrowserWindowState | undefined {
  const current = currentWindowState();
  if (!current?.isPrivate) return current;
  return (
    [...windowStates]
      .reverse()
      .find((w) => !w.isPrivate && !w.mini && isLiveWindow(w)) ?? current
  );
}

/**
 * A link or file handed over by the OS (default browser, Open With, command line): always a new
 * foreground tab. Only navigable tab URLs are accepted (web addresses and local files); the OS
 * document gate in shared/external-links.ts already narrowed which files reach here.
 */
export function openExternalBrowserTab(target: string): string | null {
  const localDocument = isLocalDocumentUrl(target);
  const url = localDocument ? target : resolveNavigationTarget(target);
  if (!url || !isNavigableUrl(url)) return null;
  const w = normalWindowState();
  const id = createTab(
    url,
    selectedSearchEngine,
    true,
    false,
    false,
    false,
    undefined,
    undefined,
    false,
    localDocument,
    w,
  );
  if (id) persistOpenTabs();
  if (id && w && !w.window.isDestroyed() && w.window !== currentBrowserWindow())
    w.window.focus();
  return id;
}

export async function translateBrowserPage(
  target: string,
  w = currentWindowState(),
): Promise<boolean> {
  const contents = activeTabOf(w)?.view?.webContents;
  return contents ? translateInPlace(contents, target) : false;
}
export async function translateBrowserText(
  text: string,
  target: string,
  w = currentWindowState(),
): Promise<boolean> {
  const contents = activeTabOf(w)?.view?.webContents;
  return contents ? translateInPlace(contents, target, text) : false;
}
export function newBrowserTab(
  input?: string,
  engine?: SearchEngineId,
  w = currentWindowState(),
): string | null {
  const id = createTab(
    input,
    engine ?? selectedSearchEngine,
    true,
    false,
    false,
    false,
    undefined,
    undefined,
    false,
    false,
    w,
  );
  if (id && w) {
    persistOpenTabs();
    // Only a blank New Tab wants the address bar. A tab opened on a URL (palette "open in new tab",
    // bookmarks) keeps focus on its page, as in Chrome, so typing and Space reach the site.
    if (!input?.trim() || input === SURFFISH_QUICK_LINKS_URL) {
      // `createTab` batches state per frame; send it before the focus request to avoid stale URL text.
      broadcastQueue.flushNow();
      setImmediate(() => sendFocusAddressToVisibleRenderer(w.window));
    }
  }
  return id;
}

/** Open extension UI only through this main-process-only path, never through address-bar navigation. */
export function openExtensionPageTab(
  url: string,
  extensionUrl: string,
  preloadPath: string,
  owner: ExtensionPageOwner,
): string | null {
  if (!preloadPath || !isBrambleExtensionUrl(url, extensionUrl)) return null;
  let tab = allTabs().find(
    (candidate) =>
      candidate.extensionPageOrigin === extensionUrl &&
      isExtensionPage(candidate, currentUrl(candidate)),
  );
  if (!tab) {
    const id = createTab(
      url,
      selectedSearchEngine,
      true,
      false,
      false,
      false,
      { extensionUrl, preloadPath, owner },
      undefined,
      false,
      false,
      normalWindowState(),
    );
    if (!id) return null;
    tab = findTab(id);
  } else {
    tab.extensionPreloadPath = preloadPath;
    tab.extensionPageOwner = owner;
    if (currentUrl(tab) !== url) {
      tab.lastUrl = url;
      tab.pendingUrl = url;
      tab.restoreHistory = null;
      tab.error = null;
      const contents = tab.view?.webContents;
      if (contents && !contents.isDestroyed()) {
        void contents.loadURL(url).catch((error: unknown) => {
          if (tab?.view?.webContents !== contents || isAbortedNavigation(error))
            return;
          noteLoadRejection(
            tab,
            error instanceof Error ? error.message : String(error),
            url,
          );
          publishState(tab.win);
        });
      } else {
        ensureTabLoaded(tab);
      }
    }
  }
  if (!tab) return null;
  // Already open (Bramble's "Create your vault" with the setup tab from earlier) or just created:
  // either way the tab comes forward in its window, over any Settings panel, like Chrome does.
  revealTabForExtension(tab);
  persistOpenTabs();
  publishState(tab.win);
  return tab.id;
}

/**
 * Put a tab in front of the user for an extension (runtime.openOptionsPage, tabs.update/create with
 * active: true): the tab active in its window, any full panel (Settings, Downloads, Bookmarks) closed
 * so the page is what shows, and the window restored, raised and focused. Activating alone left the
 * tab hidden behind an open Settings panel or in a window behind the current one.
 */
function revealTabForExtension(tab: BrowserTab): void {
  activateTabInternal(tab.id);
  const home = tab.win;
  if (!isLiveWindow(home)) return;
  const window = home.window;
  const plan = planExtensionTabReveal({
    sidebarMode: getBrowserChromeState(window).sidebarMode,
    minimized: window.isMinimized(),
    visible: window.isVisible(),
  });
  if (plan.closePanel) setBrowserChromeState({ sidebarMode: "tabs" }, window);
  if (plan.restore) window.restore();
  if (plan.show) window.show();
  window.focus();
  const contents = activeTabOf(home)?.view?.webContents;
  if (contents && !contents.isDestroyed()) contents.focus();
}

/** Open Bramble UI only through this main-process-only path, never through address-bar navigation. */
export function openBrambleExtensionTab(
  url: string,
  extensionUrl: string,
  preloadPath: string,
): string | null {
  return openExtensionPageTab(url, extensionUrl, preloadPath, "bramble");
}

export function isBrambleExtensionTab(contents: WebContents): boolean {
  const tab = tabForContents(contents);
  return Boolean(
    tab &&
    tab.extensionPageOwner === "bramble" &&
    isExtensionPage(tab, currentUrl(tab)),
  );
}

/** True when `contents` is a Surffish tab showing a page of the extension at `extensionUrl`. */
export function isExtensionPageTab(
  contents: WebContents,
  extensionUrl: string,
  owner: ExtensionPageOwner,
): boolean {
  const tab = tabForContents(contents);
  return Boolean(
    tab &&
    tab.extensionPageOwner === owner &&
    tab.extensionPageOrigin === extensionUrl &&
    isExtensionPage(tab, currentUrl(tab)),
  );
}

/** Close extension-host tabs before replacing or unloading Bramble's extension build. */
/**
 * Close the tab showing `contents` (Bramble's finished setup tab). The last tab of a window is swapped
 * for a New Tab first, so the window stays (see planSetupTabClose). False when it is not a tab.
 */
export function closeTabKeepingWindow(contents: WebContents): boolean {
  const tab = tabForContents(contents);
  if (!tab) return false;
  const w = tab.win;
  if (
    planSetupTabClose({ tabCount: w.tabs.length, mini: w.mini }) ===
    "replace-with-new-tab"
  ) {
    createTab(
      undefined,
      selectedSearchEngine,
      true,
      false,
      false,
      false,
      undefined,
      undefined,
      false,
      false,
      w,
      tab.spaceId,
    );
  }
  closeBrowserTab(tab.id, false);
  return true;
}

export function closeBrambleExtensionTabs(): void {
  for (const tab of allTabs()) {
    if (tab.extensionPageOrigin && tab.extensionPageOwner === "bramble")
      closeBrowserTab(tab.id);
  }
}

/** Close tabs showing pages of one extension (before disabling, updating, or uninstalling it). */
export function closeExtensionPageTabs(extensionUrl: string): void {
  for (const tab of allTabs()) {
    if (tab.extensionPageOrigin === extensionUrl) closeBrowserTab(tab.id);
  }
}

// ---------------------------------------------------------------------------
// chrome.tabs for Web Store extension pages (popups/options). Electron's own tabs API does not
// know Surffish's tab model, so the extension shim asks here. Tab IDs are the tab's WebContents id
// (what content scripts see as sender.tab.id); unloaded tabs get a stable synthetic id.

const syntheticExtensionTabIds = new Map<string, number>();
let nextSyntheticExtensionTabId = 1_000_000;

function extensionTabId(tab: BrowserTab): number {
  const contents = tab.view?.webContents;
  if (contents && !contents.isDestroyed()) return contents.id;
  let id = syntheticExtensionTabIds.get(tab.id);
  if (id === undefined) {
    id = nextSyntheticExtensionTabId++;
    syntheticExtensionTabIds.set(tab.id, id);
  }
  return id;
}

/** Whether the tab is in the window the user last used; left out when that is not known. */
function currentWindowFlag(tab: BrowserTab): { currentWindow?: boolean } {
  const current = currentWindowState();
  return current ? { currentWindow: tab.win === current } : {};
}

function extensionTabRecord(
  tab: BrowserTab,
  index: number,
): ExtensionTabRecord {
  const contents = tab.view?.webContents;
  const live = contents && !contents.isDestroyed();
  return {
    id: extensionTabId(tab),
    index,
    active: isActiveTab(tab),
    ...currentWindowFlag(tab),
    pinned: tab.pinned,
    url: currentUrl(tab),
    title: pageTitle(tab),
    faviconUrl: tab.faviconUrl,
    loading: Boolean(live && contents.isLoading()),
    sleeping: !live,
  };
}

function findTabByExtensionId(id: number | undefined): BrowserTab | undefined {
  if (id === undefined) {
    const active = getTab();
    return active?.isPrivate ? undefined : active;
  }
  return allTabs().find((tab) => !tab.isPrivate && extensionTabId(tab) === id);
}

/** Extensions never see private tabs (like Chrome's default "not allowed in Incognito"). */
export function listExtensionTabs(): ExtensionTabRecord[] {
  return windowStates.flatMap((w) =>
    w.tabs
      .filter((tab) => !tab.isPrivate)
      .map((tab, index) => extensionTabRecord(tab, index)),
  );
}

/** The (non-private) Surffish tab showing `contents`, for tabs.getCurrent from an extension page. */
export function getExtensionTabForContents(
  contents: WebContents,
): ExtensionTabRecord | null {
  const tab = tabForContents(contents);
  return tab && !tab.isPrivate
    ? extensionTabRecord(tab, tab.win.tabs.indexOf(tab))
    : null;
}

export function getExtensionTab(
  id: number | undefined,
): ExtensionTabRecord | null {
  const tab = findTabByExtensionId(id);
  return tab ? extensionTabRecord(tab, tab.win.tabs.indexOf(tab)) : null;
}

export function reloadExtensionTab(
  id: number | undefined,
  bypassCache: boolean,
): boolean {
  const tab = findTabByExtensionId(id);
  if (!tab) return false;
  const contents = tab.view?.webContents;
  if (!contents || contents.isDestroyed()) {
    ensureTabLoaded(tab);
    return true;
  }
  if (bypassCache) contents.reloadIgnoringCache();
  else contents.reload();
  return true;
}

/** Navigate/activate/pin a tab for an extension. `url` must already be checked by the caller. */
export function updateExtensionTab(
  id: number | undefined,
  update: { url?: string; active?: boolean; pinned?: boolean },
): ExtensionTabRecord | null {
  const tab = findTabByExtensionId(id);
  if (!tab) return null;
  if (typeof update.pinned === "boolean")
    setBrowserTabPinned(tab.id, update.pinned);
  if (update.url) {
    tab.lastUrl = update.url;
    tab.pendingUrl = update.url;
    tab.restoreHistory = null;
    tab.error = null;
    const contents = tab.view?.webContents;
    if (contents && !contents.isDestroyed())
      void contents.loadURL(update.url).catch(() => {});
    else if (isActiveTab(tab) || update.active) ensureTabLoaded(tab);
  }
  if (update.active) revealTabForExtension(tab);
  persistOpenTabs();
  publishState(tab.win);
  return extensionTabRecord(tab, tab.win.tabs.indexOf(tab));
}

/** Open a tab for an extension (http(s) or that extension's own page, checked by the caller). */
export function createExtensionTab(
  url: string | undefined,
  active: boolean,
  extensionPage?: ExtensionPageTabOptions,
): ExtensionTabRecord | null {
  const id =
    extensionPage && url
      ? openExtensionPageTab(
          url,
          extensionPage.extensionUrl,
          extensionPage.preloadPath,
          extensionPage.owner,
        )
      : createTab(
          url,
          selectedSearchEngine,
          active,
          false,
          false,
          false,
          undefined,
          undefined,
          false,
          false,
          normalWindowState(),
        );
  if (!id) return null;
  const tab = findTab(id);
  // Extension pages were already brought forward by openExtensionPageTab.
  if (tab && active && !extensionPage) revealTabForExtension(tab);
  persistOpenTabs();
  if (tab) publishState(tab.win);
  return tab ? extensionTabRecord(tab, tab.win.tabs.indexOf(tab)) : null;
}

export function removeExtensionTabs(ids: readonly number[]): void {
  for (const id of ids) {
    const tab = findTabByExtensionId(id);
    if (tab) closeBrowserTab(tab.id);
  }
}

/** A tab's live WebContents (null while it sleeps), in whichever window it is. */
export function getBrowserTabWebContents(
  id: string | null | undefined,
): WebContents | null {
  const contents = findTab(id)?.view?.webContents;
  return contents && !contents.isDestroyed() ? contents : null;
}

/** Main-frame WebContents of the active tab, when it is loaded. */
export function getActiveTabWebContents(): WebContents | null {
  const contents = getTab()?.view?.webContents;
  return contents && !contents.isDestroyed() ? contents : null;
}

export function runTabCommand(command: TabCommand, tabId = getTab()?.id): void {
  const ownerTab = findTab(tabId);
  // The mini window's tab: page commands act on it; the rest go to the browser window as usual.
  if (ownerTab?.win.mini && runMiniTabCommand(ownerTab, command)) return;
  const owner = ownerTab?.win.mini ? undefined : ownerTab?.win.window;
  if (
    owner &&
    owner !== currentBrowserWindow() &&
    isLiveWindow(windowStateFor(owner))
  ) {
    runInWindow(owner, () => runTabCommand(command, tabId));
    return;
  }
  switch (command) {
    case "miniWindow":
      if (tabId) void popOutTabToMiniWindow(tabId);
      return;
    case "close":
      closeBrowserTabFromShortcut(tabId);
      return;
    case "back":
      browserBack();
      return;
    case "forward":
      browserForward();
      return;
    case "previousTab":
      cycleBrowserTab(-1);
      return;
    case "nextTab":
      cycleBrowserTab(1);
      return;
    case "find":
      openFindBar();
      return;
    case "findNext":
      stepFind(true);
      return;
    case "findPrevious":
      stepFind(false);
      return;
    case "zoomIn":
    case "zoomOut":
    case "zoomReset":
      zoomActiveBrowserTab(
        command === "zoomIn" ? "in" : command === "zoomOut" ? "out" : "reset",
      );
      return;
    case "history":
    case "downloads":
    case "bookmarks":
      toggleBrowserPanel(command);
      return;
    case "bookmarkAllTabs":
      bookmarkAllBrowserTabs();
      return;
    case "bookmarksBar":
      toggleBookmarksBar();
      return;
    case "screenshot":
      void takeScreenshot("choose");
      return;
    case "splitView":
      toggleBrowserSplitView();
      return;
    case "focusPaneLeft":
    case "focusPaneRight":
      focusAdjacentSplitPane(command === "focusPaneLeft" ? -1 : 1);
      return;
    case "readingList":
      addTabToReadingList(tabId);
      return;
  }
  const tab = tabId ? getTab(tabId) : undefined;
  if (!tab) return;
  switch (command) {
    case "bookmark":
      if (normalizeBookmarkUrl(currentUrl(tab))) bookmarkTabAndEdit(tab.id);
      break;
    case "pin":
      setBrowserTabPinned(tab.id, !tab.pinned);
      break;
    case "duplicate":
      duplicateBrowserTab(tab.id);
      break;
    case "copyLink":
      if (isNavigableUrl(currentUrl(tab))) clipboard.writeText(currentUrl(tab));
      break;
    case "copyCleanLink":
      if (isNavigableUrl(currentUrl(tab)))
        clipboard.writeText(cleanLinkUrl(currentUrl(tab)));
      break;
    case "reload":
      reloadBrowserTab(tab.id);
      break;
    case "hardReload":
      reloadBrowserTab(tab.id, true);
      break;
    case "closeOthers":
      closeBrowserTabsRelative(tab.id, "others");
      break;
  }
}

// Shift turns these into other characters on most layouts ({ } + _); fold them back so Cmd+Shift+[ matches '['.
const SHIFTED_KEY_ALIASES: Record<string, string> = {
  "{": "[",
  "}": "]",
  "+": "=",
  _: "-",
};
const CODE_KEYS: Record<string, string> = {
  BracketLeft: "[",
  BracketRight: "]",
  Equal: "=",
  Minus: "-",
};

/** Normalises a before-input-event (Opt changes `key` on macOS, so fall back to `code`). */
export function handleBrowserShortcutInput(
  input: Electron.Input,
  tabId: string | null | undefined = getTab()?.id ?? null,
): boolean {
  if (input.type !== "keyDown" || (!input.control && !input.meta)) return false;
  // Spaces: Ctrl+1..9 on macOS (Cmd+1..9 stays tab select), Ctrl+Shift+1..9 elsewhere. Only while Spaces are on.
  const spaceDigit = /^Digit([1-9])$/.exec(input.code);
  if (
    spaceDigit &&
    spacesEnabled() &&
    !input.alt &&
    !input.meta &&
    input.control &&
    (IS_MAC ? !input.shift : input.shift)
  ) {
    selectBrowserSpaceByNumber(Number(spaceDigit[1]));
    return true;
  }
  let key = input.key.toLowerCase();
  if (input.alt) {
    if (/^Key[A-Z]$/.test(input.code)) key = input.code.slice(3).toLowerCase();
    else if (/^Digit\d$/.test(input.code)) key = input.code.slice(5);
    else if (CODE_KEYS[input.code]) key = CODE_KEYS[input.code]!;
  }
  key = SHIFTED_KEY_ALIASES[key] ?? key;
  const primary = IS_MAC ? input.meta : input.control;
  return handleBrowserShortcut(key, input.shift, tabId, input.alt, primary);
}

export function handleBrowserShortcut(
  key: string,
  shift: boolean,
  tabId: string | null | undefined = getTab()?.id ?? null,
  alt = false,
  primary = true,
): boolean {
  const ownerTab = findTab(tabId);
  // The mini window isn't a registered browser window, so it can't scope a call (runInWindow would no-op and recurse).
  const owner = ownerTab?.win.mini ? undefined : ownerTab?.win.window;
  if (
    owner &&
    owner !== currentBrowserWindow() &&
    isLiveWindow(windowStateFor(owner))
  ) {
    return runInWindow(owner, () =>
      handleBrowserShortcut(key, shift, tabId, alt, primary),
    );
  }
  // In a mini window: ⌘/Ctrl+T opens a New Tab in that mini window, ⌘/Ctrl+L shows its address field
  // (links clicked in it still open in a browser window).
  if (ownerTab?.win.mini && primary && !alt && !shift) {
    if (key === "t" && openMiniWindowNewTab(ownerTab.win.window)) return true;
    if (key === "l" && focusMiniWindowAddress(ownerTab.win.window)) return true;
  }
  // Cmd/Ctrl+G groups the sidebar's multi-selection when 2+ tabs are selected; otherwise it's Find Next.
  if (
    key === "g" &&
    !shift &&
    !alt &&
    primary &&
    tabSelectionHooks?.groupShortcut()
  )
    return true;
  for (const [command, shortcut] of Object.entries(TAB_COMMAND_SHORTCUTS) as [
    TabCommand,
    CommandShortcut,
  ][]) {
    if (shortcut.key !== key || Boolean(shortcut.alt) !== alt) continue;
    if (!shortcut.anyShift && Boolean(shortcut.shift) !== shift) continue;
    if (shortcut.primaryOnly && !primary) continue;
    // Pane focus keys are only taken while a split is on screen; otherwise the page gets them.
    if (
      (command === "focusPaneLeft" || command === "focusPaneRight") &&
      !splitOf(findTab(tabId) ?? getTab())
    )
      continue;
    runTabCommand(command, tabId ?? undefined);
    return true;
  }
  // Cmd/Ctrl+K and Cmd/Ctrl+Shift+A: the command palette wins over the page unless turned off in Settings.
  if (handleCommandPaletteShortcut(key, shift, alt, primary)) return true;
  if (alt) return false;
  if (primary && !shift && /^[1-9]$/.test(key)) {
    selectBrowserTabByNumber(Number(key));
    return true;
  }
  if (key === "l" && !shift) {
    sendFocusAddressToVisibleRenderer();
    return true;
  }
  // Cmd/Ctrl+, : the Settings tab (pressed in a mini window, it opens in a browser window).
  if (key === "," && !shift && primary) {
    openSettingsTab(undefined, ownerTab?.win.window);
    return true;
  }
  if (key === "t" && !shift) {
    newBrowserTab();
    return true;
  }
  if (key === "t" && shift) {
    reopenClosedBrowserTab();
    return true;
  }
  if ((key === "\\" || key === "|") && shift) {
    toggleTabOverview();
    return true;
  }
  if (key === "tab" && spaceTabsOf(currentWindowState()).length > 1) {
    cycleBrowserTab(shift ? -1 : 1);
    return true;
  }
  return false;
}

/** Tabs in the order the sidebar shows them: pinned icons first, then the list. */
function tabsInSidebarOrder(w = currentWindowState()): BrowserTab[] {
  const tabs = spaceTabsOf(w);
  return [
    ...tabs.filter((tab) => tab.pinned),
    ...tabs.filter((tab) => !tab.pinned),
  ];
}

/** Cmd+1..8 selects that tab, Cmd+9 the last one (as in Chrome). */
export function selectBrowserTabByNumber(number: number): void {
  // Sidebar entries: a split counts once, and selecting it lands on its last used pane.
  const w = currentWindowState();
  const ordered = tabsInSidebarOrder().flatMap((tab) => {
    const group = splitOf(tab);
    if (!group || !w) return [tab];
    if (w.tabs.find((candidate) => group.tabIds.includes(candidate.id)) !== tab)
      return [];
    const recent = pickLastUsedTab(w.recentTabIds, null, (id) =>
      group.tabIds.includes(id),
    );
    return [findTab(recent) ?? tab];
  });
  const target =
    number === 9 ? ordered[ordered.length - 1] : ordered[number - 1];
  if (!target) return;
  if (!isActiveTab(target)) activateBrowserTab(target.id);
  // From the tab overview, land on the chosen tab.
  if (isTabOverviewOpen()) closeTabOverview(target.id);
}

function closeOverviewForPanel(): void {
  if (isTabOverviewOpen()) closeTabOverview(getTab()?.id, false);
}

/** Cmd+Shift+Backspace: Settings → Privacy (Clear browsing data). */
export function openClearBrowsingData(): void {
  openSettingsTab({ section: "privacy" });
}

/** Cmd+Y / Cmd+Shift+J / Cmd+Opt+B: toggle the history sidebar, downloads or the bookmarks manager. */
function toggleBrowserPanel(mode: "history" | "downloads" | "bookmarks"): void {
  closeOverviewForPanel();
  const current = getBrowserChromeState().sidebarMode;
  setBrowserChromeState({ sidebarMode: current === mode ? "tabs" : mode });
}

// ---------------------------------------------------------------------------
// Find in page. The bar lives in the toolbar overlay renderer; main keeps the query so
// Cmd+G works with focus anywhere (page, toolbar, tab overview).

onTabInterstitialChanged(() => publishAllWindows());
onCertificateStateChanged(() => publishAllWindows());
onContinuedHttpChanged(() => publishAllWindows());

const CLOSED_FIND_STATE: FindState = {
  tabId: null,
  open: false,
  text: "",
  result: null,
};

function publishFindState(w = currentWindowState()): void {
  if (isLiveWindow(w))
    sendToWindowRenderers(w.window, "browser:find", getBrowserFindState(w));
}

export function getBrowserFindState(
  w = currentWindowState(),
): BrowserFindState {
  const findState = w?.findState ?? CLOSED_FIND_STATE;
  return {
    open: findState.open,
    text: findState.text,
    result: findState.result ? { ...findState.result } : null,
  };
}

function findContents(w: BrowserWindowState): WebContents | null {
  const tab = w.findState.tabId ? getTab(w.findState.tabId) : undefined;
  const contents = tab?.win === w ? tab.view?.webContents : null;
  return contents && !contents.isDestroyed() ? contents : null;
}

/** Cmd+F: open (or refocus) the find bar for the active page. */
export function openFindBar(): boolean {
  const w = currentWindowState();
  if (!w) return false;
  closeOverviewForPanel();
  const tab = activeTabOf(w);
  const contents = tab?.view?.webContents;
  if (
    !tab ||
    !contents ||
    contents.isDestroyed() ||
    currentUrl(tab) === SURFFISH_QUICK_LINKS_URL
  )
    return false;
  if (w.findState.tabId !== tab.id)
    w.findState = {
      tabId: tab.id,
      open: true,
      text: w.findState.text,
      result: null,
    };
  w.findState.open = true;
  publishFindState(w);
  // Focus the toolbar so typing goes to the find field; it selects the old query for retyping.
  if (
    !runInWindow(w.window, () =>
      sendToToolbarRenderer("browser:find:focus", true),
    )
  ) {
    w.findState.open = false;
    publishFindState(w);
    return false;
  }
  if (w.findState.text && !w.findState.result)
    contents.findInPage(w.findState.text, { findNext: true });
  return true;
}

/** Typing in the find field: a new search for `text` (empty clears the highlight). */
export function setBrowserFindQuery(input: unknown): void {
  const w = currentWindowState();
  if (!w || typeof input !== "string" || !w.findState.open) return;
  const text = input.slice(0, 1_000);
  const contents = findContents(w);
  w.findState.text = text;
  w.findState.result = null;
  if (!contents) return publishFindState(w);
  if (text) contents.findInPage(text, { findNext: true });
  else contents.stopFindInPage("clearSelection");
  publishFindState(w);
}

/** Enter / Cmd+G (forward) and Shift+Enter / Cmd+Shift+G (backward). */
export function stepFind(forward: boolean): void {
  const w = currentWindowState();
  if (!w) return;
  const { findState } = w;
  if (!findState.open || !findState.text || findState.tabId !== w.activeTabId) {
    openFindBar();
    return;
  }
  findContents(w)?.findInPage(findState.text, { forward, findNext: false });
}

/** Esc or the close button: clear the highlight, hide the bar, hand focus back to the page. */
export function closeFindBar(focusPage = true, w = currentWindowState()): void {
  if (!w) return;
  const contents = findContents(w);
  if (contents) contents.stopFindInPage("clearSelection");
  const wasOpen = w.findState.open;
  w.findState = {
    tabId: null,
    open: false,
    text: w.findState.text,
    result: null,
  };
  if (wasOpen) publishFindState(w);
  if (focusPage) {
    const active = activeTabOf(w)?.view?.webContents;
    if (active && !active.isDestroyed()) active.focus();
  }
}

// ---------------------------------------------------------------------------
// Page zoom, remembered per origin. Private tabs use saved levels but keep their own changes in
// memory only (forgotten with the private session).

function applySavedZoom(tab: BrowserTab, url: string): void {
  applySavedPageZoom(tab.view?.webContents, url, tab.isPrivate);
}

function zoomTab(tab: BrowserTab, action: PageZoomAction): void {
  if (stepPageZoom(tab.view?.webContents, action, tab.isPrivate) === null)
    return;
  if (isActiveTab(tab)) publishState(tab.win);
}

/** Cmd + / Cmd - / Cmd 0 and the omnibox zoom pill. */
export function zoomActiveBrowserTab(action: unknown): void {
  if (action !== "in" && action !== "out" && action !== "reset") return;
  // A Glance open over the tab owns zoom (View menu, palette): it is what the user is reading.
  const w = currentWindowState();
  if (w && zoomOpenGlance(w.window, action)) return;
  const tab = getTab();
  if (tab) zoomTab(tab, action);
}

export function setBrowserSearchEngine(engine: SearchEngineId): void {
  selectedSearchEngine = engine;
}

/** The search engine the address bar uses right now. */
export function getSelectedSearchEngine(): SearchEngineId {
  return selectedSearchEngine;
}

/**
 * The active tab's network (its page session and partition), for speculative preconnects: the
 * IPC sender's window, else the focused one. Null with no window or no active tab.
 */
export function getActiveTabNetworkContext(): {
  session: Electron.Session;
  partition: string;
  isPrivate: boolean;
} | null {
  const tab = activeTabOf(currentWindowState());
  if (!tab || tab.pdfEditor || tab.extensionPageOrigin) return null;
  return {
    session: pageSessionForTab(tab),
    partition: tab.isPrivate ? PRIVATE_PRECONNECT_KEY : partitionForTab(tab),
    isPrivate: tab.isPrivate,
  };
}

/**
 * A sleeping tab the pointer rests on in the sidebar: the URL it will wake to and its network, so
 * preconnect.ts can warm the origin before the click. Null for awake/private/local tabs.
 */
export function getSleepingTabPreconnectTarget(id: string): {
  url: string;
  context: { session: Electron.Session; partition: string; isPrivate: boolean };
} | null {
  const tab = findTab(id);
  if (!tab || tab.view || tab.isPrivate) return null;
  const url = tab.pendingUrl || tab.lastUrl;
  const context = url ? networkContextForTab(tab) : null;
  return context ? { url, context } : null;
}

export function prewakeSleepingTab(id: string, sender: WebContents): void {
  const tab = findTab(id);
  if (
    !tab ||
    tab.view ||
    tab.isPrivate ||
    tab.win.mini ||
    splitOf(tab) ||
    tab.pdfEditor ||
    tab.extensionPageOrigin ||
    !isLiveWindow(tab.win) ||
    !getWindowRenderers(tab.win.window).includes(sender) ||
    !tab.win.window.isFocused() ||
    screenOffWindows.has(tab.win.window)
  )
    return;
  const window = tab.win.window;
  const url = tab.pendingUrl || tab.lastUrl;
  const partition = partitionForTab(tab);
  const history = tab.restoreHistory;
  startTabPrewake({
    id,
    window,
    url,
    history,
    bounds: initialPageViewBounds(tab.win.browserBounds),
    preferences: tabWebPreferences(tab, false),
    ready: () => whenPageSessionReady(partition),
    stillEligible: () =>
      findTab(id) === tab &&
      tab.win.window === window &&
      !tab.view &&
      !splitOf(tab) &&
      (tab.pendingUrl || tab.lastUrl) === url &&
      tab.restoreHistory === history &&
      partitionForTab(tab) === partition,
  });
}

function networkContextForTab(
  tab: BrowserTab,
): { session: Electron.Session; partition: string; isPrivate: boolean } | null {
  if (tab.pdfEditor || tab.extensionPageOrigin) return null;
  return {
    session: pageSessionForTab(tab),
    partition: tab.isPrivate ? PRIVATE_PRECONNECT_KEY : partitionForTab(tab),
    isPrivate: tab.isPrivate,
  };
}

export function setBrowserTabSleepMinutes(
  value: unknown,
): TabSleepMinutes | null {
  if (!isTabSleepMinutes(value)) return null;
  tabSleepMinutes = value;
  for (const tab of allTabs()) {
    if (isTabOnScreen(tab)) continue;
    scheduleTabSleep(tab);
  }
  return tabSleepMinutes;
}

export function activateBrowserTab(id: string): boolean {
  const activated = activateTabInternal(id);
  if (activated) {
    persistOpenTabs();
    // Switching to a tab that lives in another window (archive restore, extensions) brings that window forward.
    const window = findTab(id)?.win.window;
    if (window && !window.isDestroyed() && window !== currentBrowserWindow())
      window.focus();
  }
  return activated;
}

export function cycleBrowserTab(offset: number): void {
  const w = currentWindowState();
  const ordered = tabsInSidebarOrder(w);
  if (!w || ordered.length < 2) return;
  const activeIndex = ordered.findIndex((tab) => tab.id === w.activeTabId);
  const nextIndex = (activeIndex + offset + ordered.length) % ordered.length;
  const next = ordered[nextIndex];
  if (next) activateBrowserTab(next.id);
}

const MAX_RECENTLY_CLOSED_TABS = 25;
interface RecentlyClosedTab {
  url: string;
  index: number;
  pinned: boolean;
}
const recentlyClosedTabs: RecentlyClosedTab[] = [];

function rememberClosedTab(tab: BrowserTab, index: number): void {
  // Extension UI pages need their preload wiring and a blank New Tab isn't worth bringing back.
  // Private tabs leave no trace, so they can't be reopened either.
  if (tab.extensionPageOrigin || tab.isPrivate) return;
  const url = currentUrl(tab);
  // Settings is one tab per window, opened from the gear / ⌘,; reopening it would make a second one.
  if (!url || url === SURFFISH_QUICK_LINKS_URL || isSettingsTab(tab)) return;
  recentlyClosedTabs.push({ url, index, pinned: tab.pinned });
  if (recentlyClosedTabs.length > MAX_RECENTLY_CLOSED_TABS)
    recentlyClosedTabs.shift();
}

/** Cmd+Shift+T: bring back the most recently closed tab at its old position. */
export function hasRecentlyClosedBrowserTabs(): boolean {
  return recentlyClosedTabs.length > 0;
}

export function reopenClosedBrowserTab(): string | null {
  const entry = recentlyClosedTabs.pop();
  if (!entry) return null;
  const id = createTab(
    entry.url,
    selectedSearchEngine,
    true,
    false,
    false,
    entry.pinned,
    undefined,
    entry.index,
  );
  if (id) persistOpenTabs();
  return id;
}

// ---------------------------------------------------------------------------
// Tab volume (tab-volume.ts): kept on the tab, remembered per site, applied by the frame preload.

/** A new document committed: another site takes its saved level (frames already asked; re-send if it changed). */
function applyTabVolumeForUrl(tab: BrowserTab, url: string): void {
  const before = tab.volume;
  if (tabVolumeForUrl(tab, url) === before) return;
  pushTabVolume(tab.view?.webContents, tab.volume);
  publishTabs(tab.win);
}

/** Set a tab's volume (0..1) and remember it for its site. */
export function setBrowserTabVolume(id: string, value: unknown): boolean {
  const tab = findTab(id);
  if (!tab) return false;
  const volume = setTabVolumeLevel(tab, currentUrl(tab), value);
  if (volume === null) return false;
  pushTabVolume(tab.view?.webContents, volume);
  publishTabs(tab.win);
  return true;
}

/** ⌘K Volume Up / Down: step the active tab's volume and say where it landed. */
export function stepActiveBrowserTabVolume(direction: 1 | -1): void {
  const tab = getTab();
  if (!tab) return;
  setBrowserTabVolume(
    tab.id,
    stepTabVolume(tab.volume, direction * TAB_VOLUME_COMMAND_STEP),
  );
  flashBrowserStatus(`Tab volume ${formatTabVolume(tab.volume)}`, 1500);
}

setTabVolumeHost({
  stateFor: (contents) => tabForContents(contents) ?? null,
  sitesReset: (origins) => {
    for (const w of windowStates) {
      let changed = false;
      for (const tab of w.tabs) {
        if (
          !tab.volumeOrigin ||
          (origins && !origins.includes(tab.volumeOrigin)) ||
          tab.volume === 1
        )
          continue;
        tab.volume = 1;
        pushTabVolume(tab.view?.webContents, 1);
        changed = true;
      }
      if (changed) publishTabs(w);
    }
  },
});

export function setBrowserTabMuted(id: string, muted: boolean): boolean {
  const contents = getTab(id)?.view?.webContents;
  if (!contents || contents.isDestroyed()) return false;
  contents.setAudioMuted(muted);
  const tab = getTab(id);
  if (tab) publishTabs(tab.win);
  return true;
}

export function closeBrowserTab(id: string, rememberClosed = true): void {
  const tab = findTab(id);
  if (!tab) return;
  const w = tab.win;
  const { tabs } = w;
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  if (!allowLeavingPdfEditor(tab, "Close Tab")) return;
  if (tab.pdfEditor) tab.pdfEditor.dirty = false;
  endWakeSnapshotForTab(id);
  forgetTabPicture(id);
  forgetSavedWakeSnapshot(tab);
  const wasActive = w.activeTabId === id;
  if (wasActive) cancelActiveMacTrackpadSwipe();
  if (wasActive) hideLinkStatus(false, w.window);
  if (w.findState.tabId === id) closeFindBar(false, w);
  if (rememberClosed) rememberClosedTab(tab, index);
  const wasSettings = isSettingsTab(tab);
  // Closing a pane leaves its partner on screen (and focused, when the closed pane was).
  const { groups, partners } = removeTabFromSplits(w.splits, id);
  w.splits = groups;
  w.recentTabIds = w.recentTabIds.filter((recent) => recent !== id);
  tabs.splice(index, 1);
  cancelSleepTimer(tab);
  if (wasActive) w.activeTabId = null;
  disposeTabView(tab);
  if (tab.isPrivate && !allTabs().some((candidate) => candidate.isPrivate))
    endPrivateSession();
  if (tabs.length === 0) {
    w.activeTabId = null;
    // The last tab of one of several windows closes that window; the final window keeps a fresh New Tab.
    // A mini window closes with its last tab.
    if (w.mini || hasOtherWindows(w)) {
      setImmediate(() => {
        if (!w.window.isDestroyed() && w.tabs.length === 0) w.window.close();
      });
      return;
    }
    createTab(
      undefined,
      selectedSearchEngine,
      true,
      false,
      false,
      false,
      undefined,
      undefined,
      false,
      false,
      w,
    );
    persistOpenTabs();
    return;
  }
  if (wasActive) {
    // Closing Settings goes back to the tab you were on before it (Settings is a detour, not a place).
    const replacement =
      findTab(partners[0]) ??
      (wasSettings ? lastUsedTabInSpace(w, tab.spaceId) : undefined) ??
      (w.mini
        ? tabs[Math.min(index, tabs.length - 1)]
        : neighbourInSpace(tabs, index, tab.spaceId));
    if (replacement) activateTabInternal(replacement.id);
    // The Space's last tab closed while other Spaces still have tabs: the Space keeps a New Tab.
    else
      createTab(
        undefined,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        false,
        false,
        w,
        tab.spaceId,
      );
  } else {
    applyTabBounds(w);
  }
  persistOpenTabs();
  publishState(w);
}

/** Other normal windows (the mini window doesn't count: closing the last browser tab never hands the app to it). */
function hasOtherWindows(w: BrowserWindowState): boolean {
  return windowStates.some(
    (other) => other !== w && !other.mini && isLiveWindow(other),
  );
}

/** Last private tab closed: wipe the in-memory session and forget its downloads. */
function endPrivateSession(): void {
  forgetPrivatePageZoom();
  forgetPrivateTabVolumes();
  for (const [id, job] of [...pendingPictures])
    if (job.wake?.isPrivate) cancelTabPictureEncode(id);
  dropPrivateWakeSnapshots();
  forgetPrivateDownloads();
  forgetCertificateState(PRIVATE_PARTITION);
  void clearPrivateSession();
}

/**
 * Cmd+W: close the tab. On the last tab of the only window, ask before closing it instead of
 * silently swapping in a fresh New Tab or letting the menu close the window. With other windows
 * open, the last tab just closes its window (like Chrome).
 */
export function closeBrowserTabFromShortcut(tabId = getTab()?.id): void {
  const w = findTab(tabId)?.win ?? currentWindowState();
  if (!w) return;
  if (w.tabs.length > 1 || w.mini || hasOtherWindows(w)) {
    if (tabId) closeBrowserTab(tabId);
    return;
  }
  const win = w.window;
  if (win.isDestroyed() || w.confirmingWindowClose) return;
  w.confirmingWindowClose = true;
  void dialog
    .showMessageBox(win, {
      type: "question",
      buttons: ["Close Window", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      message: "Close the window?",
      detail: "This is your last tab.",
    })
    .then(({ response }) => {
      if (response === 0 && !win.isDestroyed()) win.close();
    })
    .finally(() => {
      w.confirmingWindowClose = false;
    });
}

export function setBrowserTabPinned(id: string, pinned: boolean): boolean {
  const tab = getTab(id);
  if (!tab) return false;
  if (tab.pinned === pinned) return true;
  // Pinned tabs live in the Favourites strip, which has no split entries: pinning unsplits first.
  if (pinned && splitOf(tab)) {
    tab.win.splits = removeTabFromSplits(tab.win.splits, tab.id).groups;
    applyTabBounds(tab.win);
    publishState(tab.win);
  }
  tab.pinned = pinned;
  // A new pin goes to the end of the strip (pins keep the order the user gave them, never their old
  // slot in the tab list): move it right after the window's last other pinned tab.
  if (pinned) {
    const { tabs } = tab.win;
    tabs.splice(tabs.indexOf(tab), 1);
    let last = -1;
    tabs.forEach((item, index) => {
      if (item.pinned) last = index;
    });
    tabs.splice(last + 1, 0, tab);
  }
  persistOpenTabs();
  publishTabs(tab.win);
  return true;
}

/** Move Pin Left / Right (tab menu): one step along the pinned strip of the tab's Space. */
function stepPinnedTab(id: string, direction: -1 | 1): boolean {
  const tab = getTab(id);
  if (!tab?.pinned) return false;
  const pins = spaceTabsOf(tab.win, tab.spaceId)
    .filter((item) => item.pinned)
    .map((item) => item.id);
  const beforeId = pinStepBeforeId(pins, id, direction);
  return beforeId === undefined ? false : moveBrowserTab(id, beforeId);
}

/**
 * Move a tab so it lands before `beforeId` (or at the end when null). Pinned and unpinned tabs keep
 * their own groups. A `beforeId` in another window moves the tab into that window.
 */
export function moveBrowserTab(
  id: string,
  beforeId: string | null,
  groupId?: string | null,
): boolean {
  const moving = findTab(id);
  if (!moving || id === beforeId) return false;
  const before = beforeId ? findTab(beforeId) : undefined;
  if (before && before.win !== moving.win)
    return moveBrowserTabToWindow(id, before.win.window, beforeId);
  const { tabs } = moving.win;
  const from = tabs.indexOf(moving);
  if (from < 0) return false;
  // A split moves as one block, and nothing lands in between another split's panes.
  const group = splitOf(moving);
  if (group && beforeId && group.tabIds.includes(beforeId)) return false;
  const beforeGroup = before ? splitOf(before) : undefined;
  const anchorId = beforeGroup
    ? (tabs.find((item) => beforeGroup.tabIds.includes(item.id))?.id ??
      beforeId)
    : beforeId;
  const orderBefore = tabs.map((item) => item.id).join("|");
  const block = group
    ? tabs.filter((item) => group.tabIds.includes(item.id))
    : [moving];
  for (const item of block) tabs.splice(tabs.indexOf(item), 1);
  const tab = moving;
  let to = anchorId ? tabs.findIndex((item) => item.id === anchorId) : -1;
  if (to < 0) {
    // append after the last tab in the same pinned group
    let last = -1;
    tabs.forEach((item, index) => {
      if (item.pinned === tab.pinned) last = index;
    });
    to = last + 1;
  }
  tabs.splice(to, 0, ...block);
  // A sidebar drop says which group it landed in (null = outside every group); a split moves as one.
  let regrouped = false;
  if (groupId !== undefined) {
    const target =
      groupId &&
      tab.win.groups.some((candidate) => candidate.id === groupId) &&
      !tab.pinned
        ? groupId
        : null;
    for (const item of block) {
      if (item.groupId !== target) regrouped = true;
      item.groupId = target;
    }
  }
  if (!regrouped && tabs.map((item) => item.id).join("|") === orderBefore)
    return false;
  persistOpenTabs();
  publishTabs(tab.win);
  return true;
}

export function duplicateBrowserTab(id: string): string | null {
  const tab = getTab(id);
  // One Settings tab per window.
  if (!tab || isSettingsTab(tab)) return null;
  const duplicateId = createTab(
    currentUrl(tab),
    selectedSearchEngine,
    true,
    false,
    false,
    false,
    undefined,
    undefined,
    false,
    false,
    tab.win,
  );
  if (duplicateId) persistOpenTabs();
  return duplicateId;
}

export function reloadBrowserTab(id: string, ignoreCache = false): void {
  const tab = getTab(id);
  if (!tab) return;
  if (!allowLeavingPdfEditor(tab, "Reload")) return;
  if (tab.pdfEditor) tab.pdfEditor.dirty = false;
  if (tab.view && !tab.view.webContents.isDestroyed()) {
    if (ignoreCache) tab.view.webContents.reloadIgnoringCache();
    else tab.view.webContents.reload();
  } else activateTabInternal(id);
}

/** `reason`: 'memory' from the memory saver; everything else is the user asking. */
export function suspendBrowserTab(
  id: string,
  reason: "manual" | "memory" = "manual",
): Promise<boolean> {
  const tab = getTab(id);
  if (tab && !isTabOnScreen(tab))
    return hibernateTab(tab, { reason }, reason === "memory");
  return Promise.resolve(false);
}

/** Suspend every other tab in the same window (the active one stays awake). */
export function suspendOtherBrowserTabs(keepId: string): void {
  const w = findTab(keepId)?.win ?? currentWindowState();
  for (const tab of [...(w?.tabs ?? [])]) {
    if (tab.id !== keepId && !isTabOnScreen(tab))
      hibernateTab(tab, { reason: "manual" }, false);
  }
}

function closeBrowserTabsRelative(
  id: string,
  relation: "above" | "below" | "others",
): void {
  // Within the tab's Space only (the list you're looking at).
  const target = findTab(id);
  const tabs = target ? spaceTabsOf(target.win, target.spaceId) : [];
  const targetIndex = tabs.findIndex((tab) => tab.id === id);
  if (targetIndex < 0) return;
  const idsToClose = tabs.flatMap((tab, index) => {
    const shouldClose =
      relation === "above"
        ? index < targetIndex
        : relation === "below"
          ? index > targetIndex
          : tab.id !== id;
    return shouldClose ? [tab.id] : [];
  });
  for (const tabId of idsToClose) closeBrowserTab(tabId);
}

export async function navigateBrowser(
  input: string,
  engine: SearchEngineId = selectedSearchEngine,
): Promise<NavigateResult> {
  return navigateTabTo(getTab(), input, engine);
}

/** Address-bar input for `tab`: the toolbar omnibox's (current window's tab) and a mini window's address field. */
async function navigateTabTo(
  tab: BrowserTab | undefined,
  input: string,
  engine: SearchEngineId,
): Promise<NavigateResult> {
  // surffish://settings typed in the address bar: the window's Settings tab (focused, or opened). From
  // a mini window it opens in a browser window, like ⌘, there.
  const settingsTarget = parseSettingsUrl(input);
  if (settingsTarget)
    return openSettingsTab(
      settingsTarget,
      tab?.win.mini ? tab.win.window : undefined,
    )
      ? { ok: true }
      : { ok: false, reason: "cancelled" };
  // An extension's omnibox keyword ("yomi word") is handed to its own listener, which opens the
  // page it wants through tabs.create. No local navigation happens here.
  if (dispatchExtensionOmniboxInput(input)) return { ok: true };
  // A typed app scheme (mailto:, tel:, a chat/meeting deep link, …) opens the external app and
  // leaves the tab where it is, like Chrome's omnibox. Typed input is the consent.
  const external = resolveExternalProtocolTarget(input);
  if (external) {
    openExternalProtocol(external);
    return { ok: true };
  }
  const url = resolveAddressInput(input, engine);
  if (!url) return { ok: false, reason: "invalid" };
  if (!tab) return { ok: false, reason: "cancelled" };
  if (tab.pdfEditor) {
    // Leaving the editor: ask about unsaved edits, then load the address in a normal page view.
    if (!allowLeavingPdfEditor(tab, "Leave Page"))
      return { ok: false, reason: "cancelled" };
    replaceTabView(tab, null, url);
    return tab.view ? { ok: true } : { ok: false, reason: "cancelled" };
  }
  // Hand off the typed login URL before anything else: an omnibox prerender for this page would
  // otherwise be adopted below and skip both the navigation event and the regular load path.
  if (!tab.isPrivate && isTorBoxLoginUrl(url)) {
    ensureTabLoaded(tab);
    const loginContents = tab.view?.webContents;
    if (loginContents) {
      void maybeHandOffTorBoxLogin(loginContents, url);
      publishState(tab.win);
      return { ok: true };
    }
  }
  // The address bar already prerendered exactly this page for this tab (omnibox-prerender.ts): swap it in.
  const prerendered = takeOmniboxPrerender(
    tab.id,
    url,
    tabHistoryForPrerender(tab),
  );
  if (prerendered && adoptPrerenderedView(tab, prerendered))
    return { ok: true };
  const typedHttpFallback = typedHttpsFallbackUrl(input, url);
  // A URL typed on the New Tab or the Settings tab loads in that tab (it stops being Settings).
  if (
    (tab.lastUrl === SURFFISH_QUICK_LINKS_URL ||
      tab.lastUrl === SURFFISH_SETTINGS_URL) &&
    !tab.view
  ) {
    settingsTabTargets.delete(tab);
    tab.lastUrl = url;
    tab.pendingUrl = url;
    tab.error = null;
    ensureTabLoaded(tab);
    if (!tab.view) return { ok: false, reason: "cancelled" };
    // ensureTabLoaded created the view (TS still narrows tab.view to null from the check above).
    const loadedView = tab.view as WebContentsView | null;
    if (typedHttpFallback && loadedView)
      noteTypedHttpsUpgrade(loadedView.webContents, url, typedHttpFallback);
    publishState(tab.win);
    return { ok: true };
  }
  tab.error = null;
  ensureTabLoaded(tab);
  const contents = tab.view?.webContents;
  if (!contents) return { ok: false, reason: "cancelled" };
  publishState(tab.win);
  try {
    if (tab.isPrivate) await whenPageSessionReady(PRIVATE_PARTITION);
    else if (partitionForTab(tab) !== BROWSER_SESSION_PARTITION)
      await whenPageSessionReady(partitionForTab(tab));
    if (typedHttpFallback)
      noteTypedHttpsUpgrade(contents, url, typedHttpFallback);
    await contents.loadURL(url);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!tab.downloadStartedForCurrentLoad && message.includes("ERR_FAILED")) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (tab.downloadStartedForCurrentLoad) {
      tab.error = null;
      publishState(tab.win);
      return { ok: true };
    }
    if (
      message.includes("ERR_ABORTED") &&
      Date.now() - (googleHandOffAt.get(contents) ?? 0) < 5000
    ) {
      tab.error = null;
      publishState(tab.win);
      return { ok: true };
    }
    // The page superseded this load (redirect, history replace, service worker, a newer
    // navigation). did-fail-load already ignores -3; any error now belongs to the newer load.
    if (isAbortedNavigation(error)) return { ok: true };
    if (tab.view?.webContents !== contents)
      return { ok: false, reason: "cancelled" };
    // did-fail-load usually got here first with the same failure; keep its details. When it didn't
    // (a provisional failure that never committed an error page, e.g. the proxy refusing the
    // connection), the error still belongs in the page area, not a toast over a blank tab.
    if (tab.error === null) {
      tab.error = message;
      noteTabLoadError(
        tab,
        message,
        url,
        shouldShowFullPageError(parseLoadError(message).code),
      );
    }
    publishState(tab.win);
    return {
      ok: false,
      reason: "load",
      code: parseLoadError(message).code,
      message,
    };
  }
}

export function setBrowserBounds(input: unknown): void {
  const w = currentWindowState();
  if (!w || typeof input !== "object" || input === null) return;
  const bounds = input as Partial<BrowserBounds>;
  const values = [bounds.x, bounds.y, bounds.width, bounds.height];
  if (
    values.some((value) => typeof value !== "number" || !Number.isFinite(value))
  )
    return;
  // The content renderer measures its viewport (full width, from the toolbar's bottom line); live
  // pages are the card inside the frame (syncBrowserBoundsToWindow), so its report is framed too.
  w.pageArea = {
    x: Math.max(0, Math.round(bounds.x!)),
    y: Math.max(0, Math.round(bounds.y!)),
    width: Math.max(0, Math.round(bounds.width!)),
    height: Math.max(0, Math.round(bounds.height!)),
  };
  const fill = w.pageFillsWindow ?? null;
  const browserBounds = (w.browserBounds =
    fill && w.pageArea.width > 0 && w.pageArea.height > 0
      ? { x: 0, y: 0, width: fill.width, height: fill.height }
      : framePageArea(
          w.pageArea,
          w.pageFrameLeft ?? null,
          PAGE_FRAME_GAP,
          w.pageFrameRight ?? 0,
        ));
  // Page hidden (New Tab, a full panel): nothing to hover, so drop any status pill left over.
  if (browserBounds.width === 0 || browserBounds.height === 0)
    hideLinkStatus(false, w.window);
  applyTabBounds(w);
}

/**
 * The hover panel pushes the page aside (browser-shell.ts): the window's on-screen page card's left
 * edge moves `dx` px right of its frame rect and its right edge stays, so the page resizes into the
 * room beside the panel (like Zephium / Arc) rather than sliding under the window's right edge.
 * While the panel moves, `motionWidthPush` holds a resizing card at its open width so only x
 * changes per frame (one re-layout per open/close; pushedPageRect). Runs once per motion frame, so
 * the common case (one page, no split) only moves the active view and its reader; a split goes
 * through the full
 * layout so its panes and divider surface move together.
 */
export function slideBrowserPage(
  window: BaseWindow,
  dx: number,
  motionWidthPush: number | null = null,
): void {
  const w = windowStateFor(window);
  if (!isLiveWindow(w)) return;
  const next = Math.max(0, Math.round(dx));
  const hold = motionWidthPush === null ? null : Math.round(motionWidthPush);
  if ((w.pageSlideX ?? 0) === next && (w.pageSlideHold ?? null) === hold)
    return;
  w.pageSlideX = next;
  w.pageSlideHold = hold;
  const { browserBounds } = w;
  if (!(browserBounds.width > 0) || !(browserBounds.height > 0)) return;
  const active = activeTabOf(w);
  if (!active?.view || splitOf(active)) {
    applyTabBounds(w);
  } else {
    const target = pushedPageRect(
      browserBounds,
      next,
      getBrowserSidebarPushStyle(),
      hold,
    );
    const radius = (w.pageFrameLeft ?? null) !== null ? PAGE_FRAME_RADIUS : 0;
    applyPageViewFrame(active.view, target, radius);
    const reader = readerViewFor(active.view.webContents);
    if (reader) applyPageViewFrame(reader, target, radius);
  }
  // A waking tab's picture stands in for the page meanwhile: it ends once the card resizes.
  moveWakeSnapshot(w.window, (tabId) => {
    const tab = findTab(tabId);
    return tab && tab.win === w && isTabOnScreen(tab)
      ? onScreenPageBoundsOf(tab)
      : null;
  });
}

export function syncBrowserBoundsToWindow(
  width: number,
  height: number,
  overlayMode: boolean,
  window?: BaseWindow,
  frameLeft: number | null = null,
  contentOnly = false,
  frameRight = 0,
): void {
  const w = window ? windowStateFor(window) : currentWindowState();
  if (!isLiveWindow(w)) return;
  const fill = overlayMode && contentOnly && width > 0 && height > 0;
  const nextFrame =
    overlayMode && frameLeft !== null && !fill
      ? Math.max(0, Math.round(frameLeft))
      : null;
  const nextFrameRight =
    overlayMode && !fill ? Math.max(0, Math.round(frameRight)) : 0;
  const prevFill = w.pageFillsWindow ?? null;
  const frameChanged =
    nextFrame !== (w.pageFrameLeft ?? null) ||
    nextFrameRight !== (w.pageFrameRight ?? 0) ||
    fill !== (prevFill !== null) ||
    (fill && (prevFill?.width !== width || prevFill?.height !== height));
  w.pageFrameLeft = nextFrame;
  w.pageFrameRight = nextFrameRight;
  w.pageFillsWindow = fill ? { width, height } : null;
  if (!overlayMode || width <= 0 || height <= 0) return;
  const area = w.pageArea ?? w.browserBounds;
  if (area.width <= 0 || area.height <= 0) return;
  // pageArea keeps its top (the toolbar's bottom line) through fullscreen, so leaving it lands the
  // page back below the toolbar without waiting on the hidden content renderer to measure again.
  const y = Math.min(area.y, height);
  w.pageArea = { x: 0, y, width, height: Math.max(0, height - y) };
  const nextBounds: BrowserBounds = fill
    ? { x: 0, y: 0, width, height }
    : framePageArea(w.pageArea, nextFrame, PAGE_FRAME_GAP, nextFrameRight);
  const { browserBounds } = w;
  if (
    !frameChanged &&
    nextBounds.x === browserBounds.x &&
    nextBounds.y === browserBounds.y &&
    nextBounds.width === browserBounds.width &&
    nextBounds.height === browserBounds.height
  )
    return;
  w.browserBounds = nextBounds;
  applyTabBounds(w);
}

function cancelActiveMacTrackpadSwipe(): void {
  const swipe = activeMacTrackpadSwipe;
  activeMacTrackpadSwipe = null;
  nextMacTrackpadSwipeToken += 1;
  if (!swipe || swipe.contents.isDestroyed()) return;
  try {
    swipe.contents.send(MAC_SWIPE_RESET_CHANNEL);
  } catch {
    // The renderer may be closing while the trackpad gesture is settling.
  }
}

function resetMacTrackpadSwipeFor(contents: WebContents): void {
  if (activeMacTrackpadSwipe?.contents === contents) {
    activeMacTrackpadSwipe = null;
    nextMacTrackpadSwipeToken += 1;
  }
  if (process.platform !== "darwin" || contents.isDestroyed()) return;
  try {
    contents.send(MAC_SWIPE_RESET_CHANNEL);
  } catch {
    // Ignore a renderer that is already navigating away.
  }
}

/** The window a native gesture landed in (its NSWindow handle), else the focused one. */
function windowForGesture(handle: unknown): BrowserWindowState | undefined {
  if (Buffer.isBuffer(handle)) {
    const match = windowStates.find((w) => {
      try {
        return (
          isLiveWindow(w) && w.window.getNativeWindowHandle().equals(handle)
        );
      } catch {
        return false;
      }
    });
    if (match) return match;
  }
  return windowStateFor(focusedBrowserWindow()) ?? currentWindowState();
}

function beginMacTrackpadSwipe(
  request: MacTrackpadSwipeBeginRequest,
): number | undefined {
  const w = windowForGesture(request.windowHandle);
  const refuse = (reason: string): undefined => {
    if (MAC_SWIPE_DEBUG)
      console.info("[trackpad swipe] refused:", reason, {
        direction: request.direction,
        x: request.x,
        y: request.y,
        bounds: w?.browserBounds,
      });
    return undefined;
  };
  if (process.platform !== "darwin" || !isLiveWindow(w))
    return refuse("no browser window");
  const browserBounds = w.browserBounds;
  if (isTabOverviewOpen(w.window)) {
    // In the grid, horizontal swipes step the selection instead of navigating history.
    const overviewId = getTabOverviewContentsId(w.window);
    if (getTabOverviewState(w.window) !== "open" || overviewId === null)
      return refuse("tab overview animating");
    if (request.direction !== "back" && request.direction !== "forward")
      return refuse("bad request");
    cancelActiveMacTrackpadSwipe();
    if (MAC_SWIPE_DEBUG)
      console.info(
        "[trackpad swipe] tracking overview selection",
        request.direction,
      );
    return overviewId;
  }
  // The handle picks the window (windowForGesture); an unmatched handle falls back to the focused
  // window rather than rejecting the swipe (a bad compare here used to reject every swipe).
  if (
    (request.direction !== "back" && request.direction !== "forward") ||
    !Number.isFinite(request.x) ||
    !Number.isFinite(request.y)
  )
    return refuse("bad request");
  const spaceSwipe = sidebarSwipeId(w, request);
  if (spaceSwipe !== undefined) {
    cancelActiveMacTrackpadSwipe();
    if (MAC_SWIPE_DEBUG)
      console.info("[trackpad swipe] tracking Space switch", request.direction);
    return spaceSwipe;
  }
  if (
    browserBounds.width <= 0 ||
    browserBounds.height <= 0 ||
    request.x < browserBounds.x ||
    request.y < browserBounds.y ||
    request.x >= browserBounds.x + browserBounds.width ||
    request.y >= browserBounds.y + browserBounds.height
  )
    return refuse("outside page bounds");

  // In a split, the pane under the fingers navigates (focused or not).
  const tab = tabAtWindowPoint(w, request.x, request.y) ?? activeTabOf(w);
  const contents = tab?.view?.webContents;
  if (!tab || !contents || contents.isDestroyed())
    return refuse("no active tab");
  // A pinch-zoomed page pans with two fingers, so a sideways gesture over it is moving around
  // the page rather than asking for history. Pinching back out to 1x brings swipes back.
  if (isPinchZoomed(tab.pageScale)) return refuse("page is pinch-zoomed");
  const canPageConsume =
    request.direction === "back"
      ? tab.pageScrollEdges.canScrollLeft
      : tab.pageScrollEdges.canScrollRight;
  if (canPageConsume)
    return refuse(
      `page can still scroll ${JSON.stringify(tab.pageScrollEdges)}`,
    );

  try {
    const canNavigate =
      request.direction === "back"
        ? contents.navigationHistory.canGoBack()
        : contents.navigationHistory.canGoForward();
    if (!canNavigate) return refuse("no history in that direction");
    if (MAC_SWIPE_DEBUG)
      console.info("[trackpad swipe] tracking", request.direction);

    cancelActiveMacTrackpadSwipe();
    const swipe: ActiveMacTrackpadSwipe = {
      contents,
      tabId: tab.id,
      direction: request.direction,
      token: ++nextMacTrackpadSwipeToken,
    };
    activeMacTrackpadSwipe = swipe;
    contents.send(MAC_SWIPE_BEGIN_CHANNEL, {
      direction: swipe.direction,
      slide: getBrowserSwipeSlidesPage(),
    });
    return contents.id;
  } catch (error) {
    console.warn("[trackpad swipe] Could not start page navigation:", error);
    return undefined;
  }
}

function reportMacTrackpadSwipeProgress(
  contentsId: number,
  progress: number,
): void {
  if (getTabOverviewContentsIds().includes(contentsId)) return;
  const swipe = activeMacTrackpadSwipe;
  if (
    !swipe ||
    swipe.contents.id !== contentsId ||
    swipe.contents.isDestroyed()
  )
    return;
  try {
    swipe.contents.send(MAC_SWIPE_PROGRESS_CHANNEL, {
      progress: Number.isFinite(progress)
        ? Math.max(0, Math.min(1, progress))
        : 0,
    });
  } catch {
    cancelActiveMacTrackpadSwipe();
  }
}

function finishMacTrackpadSwipe(
  contentsId: number,
  direction: MacTrackpadSwipeDirection,
  committed: boolean,
  _maxProgress: number,
): void {
  if (MAC_SWIPE_DEBUG)
    console.info("[trackpad swipe] end", {
      direction,
      committed,
      maxProgress: _maxProgress,
    });
  if (finishSidebarSwipe(contentsId, direction, committed)) return;
  const overviewWindow = windowStates.find(
    (w) => getTabOverviewContentsId(w.window) === contentsId,
  );
  if (overviewWindow) {
    // Selection follows the fingers: swipe right moves right, swipe left moves left.
    if (committed)
      moveTabOverviewSelection(
        direction === "back" ? 1 : -1,
        overviewWindow.window,
      );
    return;
  }
  const swipe = activeMacTrackpadSwipe;
  if (
    !swipe ||
    swipe.contents.id !== contentsId ||
    swipe.direction !== direction
  )
    return;
  if (swipe.contents.isDestroyed()) {
    activeMacTrackpadSwipe = null;
    nextMacTrackpadSwipeToken += 1;
    return;
  }

  try {
    swipe.contents.send(MAC_SWIPE_END_CHANNEL, { committed });
  } catch {
    cancelActiveMacTrackpadSwipe();
    return;
  }

  if (!committed) {
    activeMacTrackpadSwipe = null;
    nextMacTrackpadSwipeToken += 1;
    return;
  }

  setTimeout(() => {
    if (
      activeMacTrackpadSwipe !== swipe ||
      swipe.token !== nextMacTrackpadSwipeToken
    )
      return;
    activeMacTrackpadSwipe = null;
    nextMacTrackpadSwipeToken += 1;
    const currentTab = getTab(swipe.tabId);
    if (
      !currentTab ||
      !isTabOnScreen(currentTab) ||
      currentTab.view?.webContents !== swipe.contents ||
      swipe.contents.isDestroyed() ||
      !isLiveWindow(currentTab.win)
    ) {
      resetMacTrackpadSwipeFor(swipe.contents);
      return;
    }

    try {
      const canNavigate =
        direction === "back"
          ? swipe.contents.navigationHistory.canGoBack()
          : swipe.contents.navigationHistory.canGoForward();
      if (!canNavigate) {
        resetMacTrackpadSwipeFor(swipe.contents);
      } else if (direction === "back") {
        swipe.contents.navigationHistory.goBack();
      } else {
        swipe.contents.navigationHistory.goForward();
      }
    } catch (error) {
      console.warn("[trackpad swipe] Could not commit page navigation:", error);
      resetMacTrackpadSwipeFor(swipe.contents);
    }
  }, MAC_SWIPE_SETTLE_MS + 20);
}

export function updateBrowserTrackpadScrollEdges(
  contents: WebContents,
  input: unknown,
): void {
  if (
    process.platform !== "darwin" ||
    contents.isDestroyed() ||
    typeof input !== "object" ||
    input === null
  )
    return;
  const edges = input as Partial<BrowserPageScrollEdges>;
  if (
    typeof edges.canScrollLeft !== "boolean" ||
    typeof edges.canScrollRight !== "boolean"
  )
    return;
  const tab = tabForContents(contents);
  if (tab)
    tab.pageScrollEdges = {
      canScrollLeft: edges.canScrollLeft,
      canScrollRight: edges.canScrollRight,
    };
}

export function updateBrowserPageScale(
  contents: WebContents,
  input: unknown,
): void {
  if (
    contents.isDestroyed() ||
    typeof input !== "number" ||
    !Number.isFinite(input) ||
    input <= 0
  )
    return;
  const tab = tabForContents(contents);
  if (tab) tab.pageScale = input;
}

function tabPictureChanged(tab: BrowserTab): void {
  tabPictureRevision.set(tab, (tabPictureRevision.get(tab) ?? 0) + 1);
}

/**
 * A page can be suspended manually even with automatic sleep disabled or when pinned.
 */
function tabCanSleep(tab: BrowserTab): boolean {
  return !tab.extensionPageOrigin && !tab.pdfEditor;
}

/** The tab's last picture still shows its page as it is now (see TAB_PICTURE_MAX_AGE_MS). */
function tabPictureIsCurrent(
  tab: BrowserTab,
  contents: WebContents,
  url: string,
  size: { width: number; height: number },
): boolean {
  const taken = tabPictureTaken.get(tab);
  return (
    taken !== undefined &&
    taken.contents === contents &&
    taken.revision === (tabPictureRevision.get(tab) ?? 0) &&
    taken.url === url &&
    taken.width === size.width &&
    taken.height === size.height &&
    Date.now() - taken.at < TAB_PICTURE_MAX_AGE_MS &&
    !tabsPlayingMedia.has(tab)
  );
}

function wasShownLongEnough(tab: BrowserTab): boolean {
  const shownAt = tabShownAt.get(tab);
  // Never stamped: the tab was on screen from start-up (restored session), so it counts as seen.
  return (
    shownAt === undefined || Date.now() - shownAt >= wakeSnapshotMinShownMs()
  );
}

/** WAKE_SNAPSHOT_MIN_SHOWN_MS; the perf bench lowers it (SURFFISH_WAKE_SNAPSHOT_MIN_SHOWN_MS) to time the full switch-away cost without dwelling 1.5 s per tab. */
function wakeSnapshotMinShownMs(): number {
  const override = process.env.SURFFISH_WAKE_SNAPSHOT_MIN_SHOWN_MS;
  const ms = override ? Number(override) : NaN;
  return Number.isFinite(ms) && ms >= 0 ? ms : WAKE_SNAPSHOT_MIN_SHOWN_MS;
}

function isLocalNewTab(tab: BrowserTab): boolean {
  return !tab.view && currentUrl(tab) === SURFFISH_QUICK_LINKS_URL;
}

// ---------------------------------------------------------------------------
// Settings tab (shared/settings-tab.ts)
//
// One reusable tab per browser window at surffish://settings. Like the local New Tab it has no page
// view: the window's trusted content renderer draws it, so the settings IPC never reaches a web
// page. It is never slept, discarded or archived (nothing to unload; archive skips non-web URLs),
// never in history, the omnibox (http(s) only), the recently-closed list or the saved session, and
// can't be split, duplicated or popped out to a mini window.

/** Where each Settings tab should be (section / site / category) and a revision bumped per request. */
const settingsTabTargets = new WeakMap<
  BrowserTab,
  { target: SettingsTarget; revision: number }
>();
let settingsTargetRevision = 0;
/** createTab only makes a Settings tab when openSettingsTab asks (a typed address goes through openSettingsTab). */
let creatingSettingsTab = false;

function isSettingsTab(tab: BrowserTab | undefined): boolean {
  return Boolean(
    tab &&
    !tab.view &&
    !tab.pdfEditor &&
    !tab.extensionPageOrigin &&
    tab.lastUrl === SURFFISH_SETTINGS_URL,
  );
}

function settingsTabState(
  tab: BrowserTab,
): NonNullable<BrowserState["settings"]> {
  const entry = settingsTabTargets.get(tab) ?? {
    target: { section: "settings" as const },
    revision: 0,
  };
  return { ...entry.target, revision: entry.revision };
}

/** The tab used most recently before `except` in that Space (Settings closing returns there). */
function lastUsedTabInSpace(
  w: BrowserWindowState,
  spaceId: string,
): BrowserTab | undefined {
  for (const id of w.recentTabIds) {
    const candidate = w.tabs.find((tab) => tab.id === id);
    if (candidate && candidate.spaceId === spaceId && !isSettingsTab(candidate))
      return candidate;
  }
  return undefined;
}

/**
 * The page a "this page" action from Settings means: the active tab's page, or, while the Settings
 * tab is active, the page of the tab used before it (the one closing Settings returns to).
 */
export function getPageBehindSettings(): WebContents | null {
  const w = currentWindowState();
  const active = w ? activeTabOf(w) : undefined;
  if (!w || !active) return null;
  const tab = isSettingsTab(active)
    ? lastUsedTabInSpace(w, active.spaceId)
    : active;
  const contents = tab?.view?.webContents;
  return contents && !contents.isDestroyed() ? contents : null;
}

function sessionActiveIndex(
  w: BrowserWindowState,
  kept: readonly BrowserTab[],
): number {
  const active = kept.findIndex((tab) => tab.id === w.activeTabId);
  if (active >= 0) return active;
  for (const id of w.recentTabIds) {
    const index = kept.findIndex((tab) => tab.id === id);
    if (index >= 0) return index;
  }
  return -1;
}

/** The browser window Settings opens in: never a mini window (its tabs go to a browser window). */
function settingsWindowFor(
  window?: BaseWindow | null,
): BrowserWindowState | undefined {
  const own = windowStateFor(window);
  if (own && !own.mini) return own;
  if (own?.mini) return browserTargetForMini(own);
  const current = currentWindowState();
  if (current && !current.mini) return current;
  const focused = windowStateFor(lastFocusedBrowserWindow());
  if (focused && !focused.mini) return focused;
  return browserTargetForMini(undefined);
}

/** Index in `w.tabs` right after the active tab, past the rest of its split or tab group. */
function settingsTabInsertAt(w: BrowserWindowState): number {
  const active = activeTabOf(w);
  let index = active ? w.tabs.indexOf(active) : -1;
  if (index < 0) return w.tabs.length;
  const split = splitOf(active!);
  while (index + 1 < w.tabs.length) {
    const next = w.tabs[index + 1]!;
    const sameGroup =
      active!.groupId !== null && next.groupId === active!.groupId;
    const sameSplit = split ? split.tabIds.includes(next.id) : false;
    if (!sameGroup && !sameSplit) break;
    index += 1;
  }
  return index + 1;
}

/** The Settings tab of a window, if it has one. */
export function getSettingsTabId(window?: BaseWindow | null): string | null {
  const w = settingsWindowFor(window);
  return w?.tabs.find(isSettingsTab)?.id ?? null;
}

/**
 * Open Settings: focus the window's Settings tab (pointing it at `input`'s section / site), or open
 * one right after the active tab. From a mini window or the menu bar popout it opens in a browser
 * window, which comes forward. Returns the Settings tab's id.
 */
export function openSettingsTab(
  input?: unknown,
  window?: BaseWindow | null,
): string | null {
  const target = normalizeSettingsTarget(input);
  const w = settingsWindowFor(window ?? currentBrowserWindow());
  if (!isLiveWindow(w)) return null;
  closeOverviewForPanel();
  settingsTargetRevision += 1;
  const revision = settingsTargetRevision;
  let tab = w.tabs.find(isSettingsTab);
  if (tab) {
    settingsTabTargets.set(tab, { target, revision });
    // Settings belongs to whichever Space you are in.
    if (tab.spaceId !== w.activeSpaceId) tab.spaceId = w.activeSpaceId;
    if (w.activeTabId === tab.id) publishState(w);
    else activateTabInternal(tab.id);
  } else {
    creatingSettingsTab = true;
    let id: string | null;
    try {
      id = createTab(
        SURFFISH_SETTINGS_URL,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        settingsTabInsertAt(w),
        false,
        false,
        w,
      );
    } finally {
      creatingSettingsTab = false;
    }
    tab = findTab(id);
    if (!tab) return null;
    settingsTabTargets.set(tab, { target, revision });
    publishState(w);
  }
  // A full-page panel (Downloads, Bookmarks) or History over the page closes so Settings shows.
  const mode = getBrowserChromeState(w.window).sidebarMode;
  if (mode === "downloads" || mode === "bookmarks" || mode === "history")
    setBrowserChromeState({ sidebarMode: "tabs" }, w.window, "settings tab");
  if (!w.window.isDestroyed()) {
    if (w.window.isMinimized()) w.window.restore();
    if (!w.window.isFocused()) {
      w.window.show();
      w.window.focus();
    }
  }
  // Keyboard to the content renderer (the one drawing Settings) once the layout has switched to it.
  const shown = w.window;
  setImmediate(() => {
    if (!shown.isDestroyed()) focusVisibleShellPage(shown);
  });
  return tab.id;
}

/** A settings page named by the chrome state (old callers, ⌘K): Sites lands on the active tab's site. */
function openSettingsSectionFromChrome(
  section: string,
  window: BaseWindow,
): void {
  const w = settingsWindowFor(window);
  const active = w ? activeTabOf(w) : undefined;
  const host =
    section === "site" && active && !isSettingsTab(active)
      ? settingsSiteOrigin(currentUrl(active))
      : null;
  openSettingsTab({ section, ...(host ? { host } : {}) }, w?.window ?? window);
}
setSettingsSectionOpener(openSettingsSectionFromChrome);

function thumbnailDataUrl(image: Electron.NativeImage): string {
  const { width } = nativeImagePixelSize(image);
  const scaled =
    width > THUMBNAIL_WIDTH
      ? image.resize({
          width: nativeImagePixelWidthToDip(image, THUMBNAIL_WIDTH),
          quality: "good",
        })
      : image;
  return `data:image/jpeg;base64,${scaled.toJPEG(72).toString("base64")}`;
}

/**
 * A capture waiting to be encoded (overview thumbnail, plus the wake snapshot when one is wanted).
 * Encoding runs TAB_PICTURE_ENCODE_DELAY_MS after the switch, so the tab coming on screen gets its
 * frames first. The small thumbnail is made first; the wake snapshot (device pixels, the big
 * encode) follows on its own task, so main never blocks for both at once. The tab overview flushes
 * pending encodes before it reads.
 */
interface PendingTabPicture {
  tab: BrowserTab;
  image: Electron.NativeImage;
  wake: {
    pageArea: { width: number; height: number };
    url: string;
    isPrivate: boolean;
    partition: string;
  } | null;
  timer: ReturnType<typeof setTimeout>;
}
const pendingPictures = new Map<string, PendingTabPicture>();
const TAB_PICTURE_ENCODE_DELAY_MS = 300;

function scheduleTabPictureEncode(
  tab: BrowserTab,
  image: Electron.NativeImage,
  wake: PendingTabPicture["wake"],
): void {
  cancelTabPictureEncode(tab.id);
  const timer = setTimeout(
    () => encodeTabPicture(tab.id),
    TAB_PICTURE_ENCODE_DELAY_MS,
  );
  pendingPictures.set(tab.id, { tab, image, wake, timer });
}

function cancelTabPictureEncode(id: string): void {
  const job = pendingPictures.get(id);
  if (!job) return;
  clearTimeout(job.timer);
  pendingPictures.delete(id);
}

function encodeTabPicture(id: string): void {
  const job = pendingPictures.get(id);
  if (!job) return;
  cancelTabPictureEncode(id);
  if (!allTabs().includes(job.tab)) return;
  try {
    tabThumbnails.set(id, thumbnailDataUrl(job.image));
  } catch (error) {
    console.warn("[tab picture] could not encode:", error);
  }
  const { wake, image, tab } = job;
  if (!wake) return;
  setImmediate(() => {
    // Closed meanwhile, or a newer capture is already waiting: this one is stale.
    if (!allTabs().includes(tab) || pendingPictures.has(id)) return;
    keepWakeSnapshot(
      id,
      image,
      wake.pageArea,
      wake.url,
      wake.isPrivate,
      wake.partition,
    );
  });
}

/** The tab overview is about to read thumbnails: encode every capture still waiting. */
function flushTabPictureEncodes(): void {
  for (const id of [...pendingPictures.keys()]) encodeTabPicture(id);
}

/** The tab closed: its thumbnail and wake snapshot go, including a capture still waiting to be encoded. */
function forgetTabPicture(id: string): void {
  cancelTabPictureEncode(id);
  tabThumbnails.delete(id);
  dropWakeSnapshot(id);
}

/** A tab closed by the user: its saved picture goes, unless another open tab shows the same page (quitting keeps them all). */
function forgetSavedWakeSnapshot(tab: BrowserTab): void {
  if (sessionFrozen || tab.isPrivate) return;
  const url = currentUrl(tab);
  const partition = partitionForTab(tab);
  if (
    allTabs().some(
      (other) =>
        other !== tab &&
        !other.isPrivate &&
        currentUrl(other) === url &&
        partitionForTab(other) === partition,
    )
  )
    return;
  forgetWakeSnapshotOnDisk(url, partition);
}

/** The restored window's tab on screen (alone, not a split) shows its saved picture while it loads. */
function presentRestoredTabPicture(w: BrowserWindowState): void {
  const shown = onScreenTabIds(w);
  const tab = shown.length === 1 ? findTab(shown[0]) : undefined;
  const contents = tab?.view?.webContents;
  if (!tab || !contents || tab.isPrivate || tab.pdfEditor) return;
  presentWakeSnapshotAtStartup(
    w.window,
    tab.id,
    contents,
    () => onScreenPageBoundsOf(tab),
    currentUrl(tab),
    partitionForTab(tab),
    () => isActiveTab(tab) && tab.view?.webContents === contents,
  );
}

/** After start-up: saved pictures of pages no open tab shows any more are removed (wake-snapshot-disk.ts). */
export function pruneSavedWakeSnapshots(): void {
  pruneWakeSnapshotsOnDisk(
    allTabs()
      .filter((tab) => !tab.isPrivate)
      .map((tab) => ({
        url: currentUrl(tab),
        partition: partitionForTab(tab),
      })),
  );
}

/** A wake snapshot of `url` fitting `pageArea` is stored or waiting to be encoded. */
function hasCurrentWakePicture(
  id: string,
  url: string,
  pageArea: { width: number; height: number },
): boolean {
  const pending = pendingPictures.get(id)?.wake;
  if (pending)
    return (
      pending.url === url &&
      pending.pageArea.width === pageArea.width &&
      pending.pageArea.height === pageArea.height
    );
  return hasWakeSnapshot(id, url, pageArea);
}

async function captureTabThumbnail(
  tab: BrowserTab,
  forWake = false,
): Promise<void> {
  const { browserBounds } = tab.win;
  if (
    !isActiveTab(tab) ||
    browserBounds.width <= 0 ||
    browserBounds.height <= 0
  )
    return;
  if (isLocalNewTab(tab)) {
    const image = await captureLocalNewTabPage(
      { ...browserBounds },
      tab.win.window,
    );
    if (!image || !allTabs().includes(tab)) return;
    const shot = thumbnailDataUrl(image);
    tabThumbnails.set(tab.id, shot);
    newTabThumbnail = shot;
    return;
  }
  const contents = tab.view?.webContents;
  if (!contents || contents.isDestroyed()) return;
  try {
    const bounds = pageBoundsOf(tab);
    const pageArea = forWake && tabCanSleep(tab) ? bounds : null;
    const url = currentUrl(tab);
    // Nothing changed since the last picture: the thumbnail (and wake snapshot, if one is wanted) still stand.
    if (
      (tabThumbnails.has(tab.id) || pendingPictures.has(tab.id)) &&
      tabPictureIsCurrent(tab, contents, url, bounds) &&
      (!pageArea || hasCurrentWakePicture(tab.id, url, pageArea))
    )
      return;
    const taken = {
      revision: tabPictureRevision.get(tab) ?? 0,
      contents,
      url,
      width: bounds.width,
      height: bounds.height,
      at: Date.now(),
    };
    // stayHidden: the outgoing tab is detached right after this call, and a capture still pending
    // then (a busy or still-loading page) must not hold it "visible" (unthrottled) until it lands.
    const image = await capturePageWithin(contents, undefined, {
      stayHidden: true,
    });
    if (!image || contents.isDestroyed() || !allTabs().includes(tab)) return;
    tabPictureTaken.set(tab, taken);
    const wake =
      pageArea && tab.view?.webContents === contents
        ? {
            pageArea,
            url,
            isPrivate: tab.isPrivate,
            partition: partitionForTab(tab),
          }
        : null;
    scheduleTabPictureEncode(tab, image, wake);
  } catch {
    // A page that is navigating or crashing just keeps its previous thumbnail.
  }
}

async function getTabOverviewItems(
  w: BrowserWindowState,
): Promise<TabOverviewItem[]> {
  const active = activeTabOf(w);
  if (active) {
    // Fresh shot of what is on screen right now; don't hold the gesture up for a slow page.
    await Promise.race([
      captureTabThumbnail(active),
      new Promise((resolve) => setTimeout(resolve, 120)),
    ]);
  }
  flushTabPictureEncodes();
  return getTabSummaries(w).map((summary) => ({
    id: summary.id,
    url: summary.url,
    title: summary.title,
    faviconUrl: summary.faviconUrl,
    active: summary.active,
    pinned: summary.pinned,
    sleeping: summary.sleeping,
    newTab: summary.url === SURFFISH_QUICK_LINKS_URL,
    thumbnail:
      tabThumbnails.get(summary.id) ??
      (summary.url === SURFFISH_QUICK_LINKS_URL ? newTabThumbnail : null),
  }));
}

// How much pinch (summed NSEvent magnification) carries the overview the whole way in or out.
const PINCH_FULL_TRAVEL = 0.55;
// Progress per second at release that counts as a flick, whatever the distance travelled.
const PINCH_FLICK_SPEED = 1.6;
let pinchMode: "none" | "open" | "close" | "swallow" = "none";
let pinchWindow: BaseWindow | null = null;
let pinchSamples: { at: number; progress: number }[] = [];

function pinchProgress(magnification: number): number {
  const travel = magnification / PINCH_FULL_TRAVEL;
  const progress = pinchMode === "open" ? -travel : 1 - travel;
  return Math.min(1.25, Math.max(-0.05, progress));
}

function trackPinchProgress(magnification: number): number {
  const progress = pinchProgress(magnification);
  const now = Date.now();
  pinchSamples.push({ at: now, progress });
  while (pinchSamples.length > 2 && now - pinchSamples[0]!.at > 120)
    pinchSamples.shift();
  setTabOverviewProgress(progress, pinchWindow);
  return progress;
}

function pinchVelocity(): number {
  const first = pinchSamples[0];
  const last = pinchSamples[pinchSamples.length - 1];
  if (!first || !last || last.at - first.at < 8) return 0;
  return (last.progress - first.progress) / ((last.at - first.at) / 1000);
}

function handleMacTrackpadPinch(
  phase: MacTrackpadPinchPhase,
  magnification: number,
): boolean {
  if (MAC_SWIPE_DEBUG && phase !== "change") {
    console.info("[trackpad swipe] pinch", phase, {
      magnification,
      mode: pinchMode,
      overview: getTabOverviewState(pinchWindow),
      pageScale: getTab()?.pageScale,
    });
  }
  if (phase === "begin") {
    pinchSamples = [];
    pinchMode = "none";
    const w = windowStateFor(focusedBrowserWindow()) ?? currentWindowState();
    pinchWindow = w?.window ?? null;
    const overview = getTabOverviewState(pinchWindow);
    if (overview === "opening" || overview === "closing") {
      // Mid-animation: eat the pinch so the page underneath doesn't zoom.
      pinchMode = "swallow";
      return true;
    }
    if (overview === "open") {
      pinchMode = magnification > 0 ? "close" : "swallow";
      if (pinchMode === "close") {
        // Swap the page underneath now so it is already there as the selected card grows into it.
        const selected = getTabOverviewSelectedId(pinchWindow);
        if (selected && selected !== w?.activeTabId)
          activateBrowserTab(selected);
        trackPinchProgress(magnification);
      }
      return true;
    }
    // A Glance on screen: the pinch is its page's (visual zoom), never the tab overview's.
    if (isGlanceOpenIn(pinchWindow)) return false;
    if (magnification > 0) return false;
    if (!isLiveWindow(w) || !w.window.isFocused()) return false;
    const tab = activeTabOf(w);
    // Pinching in on a zoomed-in page should zoom it back out, not open the overview.
    if (!tab || isPinchZoomed(tab.pageScale)) return false;
    pinchMode = "open";
    void openTabOverview({ interactive: true }, w.window);
    trackPinchProgress(magnification);
    return true;
  }

  const mode = pinchMode;
  if (mode === "none" || mode === "swallow") {
    if (phase !== "change") pinchMode = "none";
    return mode === "swallow";
  }
  if (phase === "change") {
    trackPinchProgress(magnification);
    return true;
  }

  const progress =
    pinchSamples[pinchSamples.length - 1]?.progress ??
    (mode === "open" ? 0 : 1);
  const velocity = pinchVelocity();
  pinchMode = "none";
  pinchSamples = [];
  if (phase === "cancel") {
    settleTabOverview(mode === "close", undefined, true, pinchWindow);
    return true;
  }
  // Released: a flick wins, otherwise go wherever it is closer to.
  const open =
    velocity > PINCH_FLICK_SPEED
      ? true
      : velocity < -PINCH_FLICK_SPEED
        ? false
        : mode === "open"
          ? progress > 0.4
          : progress > 0.6;
  if (MAC_SWIPE_DEBUG)
    console.info("[trackpad swipe] pinch released", {
      mode,
      progress,
      velocity,
      open,
    });
  settleTabOverview(
    open,
    open ? undefined : (windowStateFor(pinchWindow)?.activeTabId ?? undefined),
    true,
    pinchWindow,
  );
  return true;
}

export function browserBack(): void {
  if (getTab()?.pdfEditor) {
    closePdfEditor();
    return;
  }
  const contents = getTab()?.view?.webContents;
  if (contents?.navigationHistory.canGoBack())
    contents.navigationHistory.goBack();
}

export function browserForward(): void {
  const contents = getTab()?.view?.webContents;
  if (contents?.navigationHistory.canGoForward())
    contents.navigationHistory.goForward();
}

/** Navigation history entries the press-and-hold Back/Forward menu lists for the active tab (the focused split pane). */
export function getBrowserNavHistory(
  direction: NavHistoryDirection,
): BrowserNavHistoryMenu {
  const tab = getTab();
  const contents = tab?.view?.webContents;
  if (!tab || tab.pdfEditor || !contents || contents.isDestroyed())
    return { direction, entries: [], total: 0 };
  const history = contents.navigationHistory;
  const all = history.getAllEntries().map((entry) => ({
    url: entry.url,
    title: entry.url === SURFFISH_QUICK_LINKS_URL ? "New Tab" : entry.title,
  }));
  const menu = navHistoryMenu(all, history.getActiveIndex(), direction);
  return {
    ...menu,
    // Read-only lookups in the favicon cache: nothing is fetched or written, private tabs included.
    entries: menu.entries.map((entry) => ({
      ...entry,
      faviconUrl: /^https?:\/\//i.test(entry.url)
        ? getCachedBrowserSiteFavicon(entry.url)
        : null,
    })),
  };
}

/**
 * Go to one entry of the active tab's history (a row of the Back/Forward menu), or open that
 * entry's URL in a new tab right after it (Cmd/Ctrl- or middle-click), keeping private tabs private.
 */
export function browserGoToNavHistory(
  index: number,
  disposition: NavHistoryOpenDisposition = "current",
): boolean {
  const tab = getTab();
  const contents = tab?.view?.webContents;
  if (!tab || tab.pdfEditor || !contents || contents.isDestroyed())
    return false;
  const history = contents.navigationHistory;
  if (!isNavHistoryTarget(index, history.length(), history.getActiveIndex()))
    return false;
  if (disposition === "current") {
    history.goToIndex(index);
    return true;
  }
  const url = history.getEntryAtIndex(index)?.url;
  if (!url) return false;
  const w = tab.win;
  const position = w.tabs.indexOf(tab);
  const id = createTab(
    url,
    selectedSearchEngine,
    disposition === "foreground-tab",
    false,
    disposition === "background-tab",
    false,
    undefined,
    position >= 0 ? position + 1 : undefined,
    tab.isPrivate,
    false,
    w,
    tab.spaceId,
  );
  if (id) persistOpenTabs();
  return Boolean(id);
}

export function browserReload(): void {
  const id = getTab()?.id;
  if (id) reloadBrowserTab(id);
}

/** "Back to <page>" on an in-page error whose failed load never replaced the page: just hide it. */
export function dismissActiveLoadError(): boolean {
  const tab = getTab();
  if (!tab || !tab.error) return false;
  tab.error = null;
  publishState(tab.win);
  return true;
}

/** The active tab currently shows a load error (certificate viewer: show the failure, not a stale record). */
export function activeTabHasLoadError(): boolean {
  return Boolean(getTab()?.error);
}

/** The active tab's current load-error details, for main-side actions on the error page. */
export function activeTabLoadError(): BrowserLoadError | null {
  const tab = getTab();
  if (!tab) return null;
  const contents = tab.view?.webContents;
  return tabLoadError(
    tab,
    tab.error,
    currentUrl(tab),
    contents && !contents.isDestroyed() ? contents : undefined,
  );
}

export function browserStop(): void {
  getTab()?.view?.webContents.stop();
}

export async function browserPictureInPicture(): Promise<boolean> {
  const contents = getTab()?.view?.webContents;
  if (!contents || contents.isDestroyed()) return false;
  try {
    const result = await contents.executeJavaScript(
      `(async () => {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
        return true
      }
      const videos = [...document.querySelectorAll('video')]
      const video = videos.find((item) => !item.disablePictureInPicture && !item.paused && item.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
        || videos.find((item) => !item.disablePictureInPicture && item.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
      if (!video || typeof video.requestPictureInPicture !== 'function') return false
      await video.requestPictureInPicture()
      return document.pictureInPictureElement === video
    })()`,
      true,
    );
    return result === true;
  } catch {
    return false;
  }
}

// A blocked permission shouldn't look like a broken page: flash a short notice over the active tab.
const shouldToastPermission = createPermissionToastThrottle();
onPermissionDenied((contents, permission, requestingUrl) => {
  const tab = tabForContents(contents);
  if (!tab?.view || !isTabOnScreen(tab) || contents.isDestroyed()) return;
  let origin = "";
  try {
    origin = new URL(requestingUrl).origin;
  } catch {
    // Unknown origin: still say what was blocked.
  }
  if (!shouldToastPermission(permission, origin)) return;
  flashLinkStatus(
    permissionDeniedMessage(permission, origin),
    pageBoundsOf(tab),
    3200,
    tab.win.window,
  );
});

// ---------------------------------------------------------------------------
// Tab archive hooks (the feature itself lives in tab-archive.ts)

export function getBrowserTabArchiveCandidates(): TabArchiveCandidate[] {
  return allTabs().map((tab) => {
    const contents =
      tab.view && !tab.view.webContents.isDestroyed()
        ? tab.view.webContents
        : null;
    return {
      id: tab.id,
      url: currentUrl(tab),
      pinned: tab.pinned,
      // Both panes of a split on screen count as in use.
      active: isTabOnScreen(tab),
      // Playing, or paused recently: auto-archive and the memory saver keep its media session.
      audible: tabHoldsMediaSession(contents),
      private: tab.isPrivate,
      extensionPage: Boolean(tab.extensionPageOrigin),
      unsavedPdfEdits: Boolean(tab.pdfEditor?.dirty),
      inactiveSince: isTabOnScreen(tab) ? null : tab.inactiveSince,
    };
  });
}

/** Ids of every tab in the same window as `id` (the tab included). */
export function getBrowserTabIdsInSameWindow(id: string): string[] {
  // "Other tabs" means the ones in the same window and Space.
  const tab = findTab(id);
  return tab
    ? spaceTabsOf(tab.win, tab.spaceId).map((candidate) => candidate.id)
    : [];
}

export interface BrowserTabArchiveCapture {
  url: string;
  title: string;
  faviconUrl: string | null;
  /** The tab's Space (only while Spaces are on); a restore goes back there if it still exists. */
  spaceId?: string;
  spaceName?: string;
  /** The tab's group label and colour, kept with the archived tab. */
  groupName?: string;
  groupColor?: string;
  history?: { entries: Electron.NavigationEntry[]; index: number };
}

/** What the archive keeps of a tab: URL, title, favicon and (when loaded) its back/forward list. */
export function captureBrowserTabForArchive(
  id: string,
): BrowserTabArchiveCapture | null {
  const tab = getTab(id);
  if (!tab || tab.isPrivate || tab.extensionPageOrigin) return null;
  const capture: BrowserTabArchiveCapture = {
    url: currentUrl(tab),
    title: pageTitle(tab),
    faviconUrl: tab.faviconUrl,
  };
  const group = tab.win.groups.find(
    (candidate) => candidate.id === tab.groupId,
  );
  if (group) {
    capture.groupName = tabGroupLabel(group);
    capture.groupColor = group.color;
  }
  if (spacesEnabled()) {
    capture.spaceId = tab.spaceId;
    capture.spaceName = getSpace(tab.spaceId)?.name ?? "Default";
  }
  const contents =
    tab.view && !tab.view.webContents.isDestroyed()
      ? tab.view.webContents
      : null;
  if (contents && !tab.pdfEditor) {
    try {
      capture.history = {
        entries: contents.navigationHistory.getAllEntries(),
        index: contents.navigationHistory.getActiveIndex(),
      };
    } catch {
      // Older runtimes or a page mid-teardown: the URL alone still restores the tab.
    }
  }
  return capture;
}

/** Close a tab into the archive (it doesn't go on the Reopen Closed Tab stack). True when it closed. */
export function closeBrowserTabForArchive(id: string): boolean {
  closeBrowserTab(id, false);
  return !getTab(id);
}

/** Reopen an archived tab into the focused (or last focused) normal window; background tabs stay asleep until first opened. */
export function openArchivedBrowserTab(
  url: string,
  history: { entries: Electron.NavigationEntry[]; index: number } | undefined,
  activate = true,
  spaceId?: string,
): string | null {
  const w = normalWindowState();
  // Back into its Space when that still exists (else the window's current Space).
  const id = createTab(
    url,
    selectedSearchEngine,
    activate,
    true,
    false,
    false,
    undefined,
    undefined,
    false,
    false,
    w,
    spaceId && getSpace(spaceId) ? spaceId : undefined,
  );
  const tab = id ? getTab(id) : undefined;
  if (!tab) return null;
  if (history && history.entries.length > 0) tab.restoreHistory = history;
  if (activate) activateTabInternal(tab.id);
  else publishState(tab.win);
  persistOpenTabs();
  return id;
}

export function flashBrowserStatus(message: string, durationMs = 2000): void {
  const w = currentWindowState();
  if (w) flashLinkStatus(message, w.browserBounds, durationMs, w.window);
}

// ---------------------------------------------------------------------------
// Split view: two tabs' pages side by side (state and layout math live in ../shared/split-view).
// The window's active tab is the focused pane, so everything that acts on "the active tab" (find,
// zoom, reader, screenshots, the address bar, Cmd+W) acts on the focused pane.

/** Keep each split's tabs adjacent in the tab list (the sidebar draws them as one entry) and drop stale splits. */
function keepSplitTabsTogether(w: BrowserWindowState): void {
  if (w.splits.length === 0) return;
  const present = new Set(w.tabs.map((tab) => tab.id));
  for (const group of [...w.splits]) {
    for (const id of group.tabIds) {
      if (!present.has(id) || findTab(id)?.pinned)
        w.splits = removeTabFromSplits(w.splits, id).groups;
    }
  }
  const order = orderTabsForSplits(
    w.tabs.map((tab) => tab.id),
    w.splits,
  );
  if (order.every((id, index) => w.tabs[index]?.id === id)) return;
  const byId = new Map(w.tabs.map((tab) => [tab.id, tab]));
  w.tabs.splice(0, w.tabs.length, ...order.map((id) => byId.get(id)!));
}

/** Can this tab be a pane? Not pinned (Favourites strip), and not the local New Tab page (it has no page view). */
function canSplitTab(tab: BrowserTab | undefined): tab is BrowserTab {
  return Boolean(
    tab &&
    isLiveWindow(tab.win) &&
    !tab.pinned &&
    currentUrl(tab) !== SURFFISH_QUICK_LINKS_URL &&
    !isSettingsTab(tab),
  );
}

/** Same window, both splittable, and never a private tab next to a normal one. */
function canSplitTogether(
  a: BrowserTab | undefined,
  b: BrowserTab | undefined,
): boolean {
  return (
    canSplitTab(a) &&
    canSplitTab(b) &&
    a !== b &&
    a.win === b.win &&
    a.isPrivate === b.isPrivate &&
    a.spaceId === b.spaceId
  );
}

function splitWith(
  ids: readonly string[],
  focusId: string,
  sizes?: readonly number[],
): boolean {
  const tabs = ids.map((id) => findTab(id));
  const first = tabs[0];
  if (
    !first ||
    tabs.length < 2 ||
    tabs.length > MAX_SPLIT_PANES ||
    tabs.some((tab) =>
      tab === first ? !canSplitTab(tab) : !canSplitTogether(first, tab),
    )
  )
    return false;
  const w = first.win;
  // A tab can only be in one split: take the tabs out of the ones they were in.
  for (const tab of tabs)
    w.splits = removeTabFromSplits(w.splits, tab!.id).groups;
  const group = createSplitGroup(randomUUID(), ids, sizes);
  if (!group) return false;
  w.splits.push(group);
  keepSplitTabsTogether(w);
  if (isTabOverviewOpen(w.window)) closeTabOverview(focusId, false);
  activateTabInternal(focusId);
  persistOpenTabs();
  return true;
}

/** "Split with…": `id` on the left, `otherId` on the right, `id` focused. */
export function splitBrowserTabWith(id: string, otherId: string): boolean {
  return splitWith([id, otherId], id);
}

/**
 * "Open in Split View": show `id` next to the active tab. When a split is already on screen, `id`
 * takes the place of the pane that isn't focused.
 */
export function openBrowserTabInSplitView(id: string): boolean {
  const tab = findTab(id);
  const active = tab ? activeTabOf(tab.win) : undefined;
  if (!tab || !active || active === tab) return false;
  const group = splitOf(active);
  if (!group) return splitWith([active.id, id], id);
  if (group.tabIds.includes(id) || !canSplitTogether(active, tab)) return false;
  const replaced = group.tabIds.find((paneId) => paneId !== active.id);
  if (!replaced) return false;
  const w = tab.win;
  w.splits = removeTabFromSplits(w.splits, id).groups;
  w.splits = w.splits.map((candidate) =>
    candidate.id === group.id
      ? replaceSplitPane(candidate, replaced, id)
      : candidate,
  );
  keepSplitTabsTogether(w);
  activateTabInternal(id);
  const left = findTab(replaced);
  if (left && !isTabOnScreen(left)) markTabInactive(left);
  persistOpenTabs();
  publishState(w);
  return true;
}

/** Tabs the "Split with…" menu offers for `id`: the window's other splittable tabs, most recently used first. */
function splitCandidates(tab: BrowserTab): BrowserTab[] {
  const w = tab.win;
  const rank = (candidate: BrowserTab): number => {
    const index = w.recentTabIds.indexOf(candidate.id);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  return w.tabs
    .filter(
      (candidate) => canSplitTogether(tab, candidate) && !splitOf(candidate),
    )
    .sort((a, b) => rank(a) - rank(b));
}

/** Cmd/Ctrl+Shift+=: split the active tab with the last used one (active on the left), or unsplit. */
export function toggleBrowserSplitView(): boolean {
  const w = currentWindowState();
  const active = activeTabOf(w);
  if (!w || !active) return false;
  if (splitOf(active)) return unsplitBrowserTab(active.id);
  const other =
    pickLastUsedTab(
      w.recentTabIds,
      active.id,
      (id) => canSplitTogether(active, findTab(id)) && !splitOf(findTab(id)),
    ) ?? splitCandidates(active)[0]?.id;
  if (!other || !canSplitTab(active)) {
    const message = canSplitTab(active)
      ? "Open another tab to split with"
      : (active as BrowserTab).pinned
        ? "Unpin the tab to split it"
        : "Open a page to split it";
    flashLinkStatus(message, w.browserBounds, 2200, w.window);
    return false;
  }
  return splitWith([active.id, other], active.id);
}

/** Unsplit the split `id` is in; the focused pane stays on screen. */
export function unsplitBrowserTab(id = getTab()?.id): boolean {
  const tab = findTab(id);
  const group = splitOf(tab);
  if (!tab || !group) return false;
  const w = tab.win;
  const wasOnScreen = onScreenTabIds(w);
  w.splits = w.splits.filter((candidate) => candidate !== group);
  const nowOnScreen = onScreenTabIds(w);
  for (const goneId of wasOnScreen) {
    const gone = nowOnScreen.includes(goneId) ? undefined : findTab(goneId);
    if (gone) markTabInactive(gone);
  }
  applyTabBounds(w);
  persistOpenTabs();
  publishState(w);
  return true;
}

/** Swap the panes of the split `id` is in (the layout stays, the pages trade places). */
export function swapBrowserSplitPanes(id = getTab()?.id): boolean {
  const tab = findTab(id);
  const group = splitOf(tab);
  if (!tab || !group) return false;
  const w = tab.win;
  w.splits = w.splits.map((candidate) =>
    candidate === group ? swapSplitPanes(candidate) : candidate,
  );
  keepSplitTabsTogether(w);
  applyTabBounds(w);
  persistOpenTabs();
  publishState(w);
  return true;
}

/** Pop a pane out into its own tab (placed right after the split) and show it on its own. */
export function popOutBrowserSplitPane(id = getTab()?.id): boolean {
  const tab = findTab(id);
  const group = splitOf(tab);
  if (!tab || !group) return false;
  const w = tab.win;
  w.splits = removeTabFromSplits(w.splits, tab.id).groups;
  const from = w.tabs.indexOf(tab);
  const lastMember = Math.max(
    ...group.tabIds.map((memberId) =>
      w.tabs.findIndex((candidate) => candidate.id === memberId),
    ),
  );
  if (from >= 0 && lastMember > from) {
    w.tabs.splice(from, 1);
    w.tabs.splice(lastMember, 0, tab);
  }
  activateTabInternal(tab.id);
  persistOpenTabs();
  return true;
}

/** Make the pane showing `id` the focused one (the active tab), optionally moving keyboard focus into it. */
function focusSplitPane(id: string | undefined, focusContents = true): boolean {
  const tab = findTab(id);
  if (!tab || !isTabOnScreen(tab)) return false;
  if (isActiveTab(tab)) {
    if (focusContents) tab.view?.webContents.focus();
    return true;
  }
  const w = tab.win;
  if (focusContents) {
    activateTabInternal(tab.id);
  } else {
    // A click already put the keyboard there; just move the active tab without refocusing.
    cancelActiveMacTrackpadSwipe();
    hideLinkStatus(false, w.window);
    if (w.findState.open) closeFindBar(false, w);
    w.activeTabId = tab.id;
    tabShownAt.set(tab, Date.now());
    w.recentTabIds = noteRecentTab(w.recentTabIds, tab.id);
    applyTabBounds(w);
    publishState(w);
  }
  persistOpenTabs();
  return true;
}

/** Cmd/Ctrl+Alt+Left/Right: focus the pane to the left/right of the focused one. */
export function focusAdjacentSplitPane(offset: number): boolean {
  const active = getTab();
  const group = splitOf(active);
  if (!active || !group) return false;
  const index = group.tabIds.indexOf(active.id);
  const next =
    group.tabIds[
      Math.max(0, Math.min(group.tabIds.length - 1, index + offset))
    ];
  return next !== active.id && focusSplitPane(next, true);
}

/** Even out the split on screen (double-click on the divider). */
export function resetBrowserSplitSizes(): boolean {
  const w = currentWindowState();
  const group = splitOf(activeTabOf(w));
  if (!w || !group) return false;
  w.splits = w.splits.map((candidate) =>
    candidate === group
      ? { ...candidate, sizes: group.tabIds.map(() => 1 / group.tabIds.length) }
      : candidate,
  );
  applyTabBounds(w);
  persistOpenTabs();
  return true;
}

/** The tab whose pane is under a window-coordinate point (null when no split is on screen). */
function tabAtWindowPoint(
  w: BrowserWindowState,
  x: number,
  y: number,
): BrowserTab | undefined {
  const group = splitOf(activeTabOf(w));
  if (!group || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const layout = splitPaneRects(w.browserBounds, group.sizes);
  const index = layout.cells.findIndex(
    (cell) =>
      x >= cell.x &&
      x < cell.x + cell.width &&
      y >= cell.y &&
      y < cell.y + cell.height,
  );
  return index >= 0 ? findTab(group.tabIds[index]) : undefined;
}

/** A sidebar tab dropped over its own window's page area: the outer left/right edge splits it with the page. */
function dropTabOnPageEdge(
  tab: BrowserTab,
  screenPoint: { x: number; y: number },
): boolean {
  const w = tab.win;
  let content: Electron.Rectangle;
  try {
    content = w.window.getContentBounds();
  } catch {
    return false;
  }
  const side = splitDropSide(
    w.browserBounds,
    screenPoint.x - content.x,
    screenPoint.y - content.y,
  );
  return side ? dropTabIntoSplit(tab.id, side) : false;
}

/**
 * Put `id` on the `side` of the page on screen: a new split with the active tab, or (when a split is
 * already on screen) in place of the pane on that side.
 */
export function dropTabIntoSplit(id: string, side: "left" | "right"): boolean {
  const tab = findTab(id);
  const w = tab?.win;
  const active = activeTabOf(w);
  if (!tab || !w || !active || tab === active || splitOf(tab)) return false;
  const group = splitOf(active);
  if (!group)
    return splitWith(
      side === "left" ? [tab.id, active.id] : [active.id, tab.id],
      tab.id,
    );
  if (!canSplitTogether(active, tab)) return false;
  const replaced =
    side === "left" ? group.tabIds[0]! : group.tabIds[group.tabIds.length - 1]!;
  w.splits = w.splits.map((candidate) =>
    candidate === group
      ? replaceSplitPane(candidate, replaced, tab.id)
      : candidate,
  );
  keepSplitTabsTogether(w);
  activateTabInternal(tab.id);
  const gone = findTab(replaced);
  if (gone && !isTabOnScreen(gone)) markTabInactive(gone);
  persistOpenTabs();
  publishState(w);
  return true;
}

/** Tab context-menu items: split actions for a pane, or the ways to split a plain tab. */
function splitTabMenuItems(tab: BrowserTab): MenuItemConstructorOptions[] {
  const group = splitOf(tab);
  if (group) {
    return [
      {
        label: "Swap Split Panes",
        click: () => {
          swapBrowserSplitPanes(tab.id);
        },
      },
      {
        label: "Open Pane as Its Own Tab",
        click: () => {
          popOutBrowserSplitPane(tab.id);
        },
      },
      {
        label: "Unsplit Tabs",
        ...tabMenuAccelerator("splitView"),
        click: () => {
          unsplitBrowserTab(tab.id);
        },
      },
      { type: "separator" },
    ];
  }
  const active = activeTabOf(tab.win);
  const candidates = canSplitTab(tab) ? splitCandidates(tab).slice(0, 20) : [];
  const short = (title: string): string =>
    title.length > 48 ? `${title.slice(0, 47)}…` : title;
  return [
    {
      label: "Open in Split View",
      enabled: Boolean(
        active && active !== tab && canSplitTogether(active, tab),
      ),
      click: () => {
        openBrowserTabInSplitView(tab.id);
      },
    },
    {
      label: "Split with…",
      enabled: candidates.length > 0,
      submenu:
        candidates.length > 0
          ? candidates.map((candidate): MenuItemConstructorOptions => ({
              label: short(pageTitle(candidate)),
              click: () => {
                splitBrowserTabWith(tab.id, candidate.id);
              },
            }))
          : [{ label: "No other tabs to split with", enabled: false }],
    },
    { type: "separator" },
  ];
}

/** The divider and pane-margin input from the split surface behind the panes. */
function attachSplitSurface(w: BrowserWindowState): void {
  const group = (): SplitGroup | undefined => splitOf(activeTabOf(w));
  setSplitSurfaceHandlers(w.window, {
    resize: (index, x) => {
      const current = group();
      if (!current) return;
      const sizes = resizeSplitAt(w.browserBounds, current.sizes, index, x);
      w.splits = w.splits.map((candidate) =>
        candidate === current ? { ...candidate, sizes } : candidate,
      );
      applyTabBounds(w);
    },
    resizeEnd: () => persistOpenTabs(),
    reset: () => {
      runInWindow(w.window, () => resetBrowserSplitSizes());
    },
    focusPane: (index) => {
      focusSplitPane(group()?.tabIds[index], true);
    },
  });
}

/** Split views of the current window, for the renderer and smoke tests. */
export interface BrowserSplitSnapshot {
  splits: { id: string; tabIds: string[]; sizes: number[] }[];
  /** The split on screen, with each pane's view bounds (window coordinates). */
  visible: {
    id: string;
    focusedTabId: string;
    panes: BrowserBounds[];
    dividers: BrowserBounds[];
  } | null;
}

export function getBrowserSplitState(): BrowserSplitSnapshot {
  const w = currentWindowState();
  const group = splitOf(activeTabOf(w));
  const layout =
    w && group ? splitPaneRects(w.browserBounds, group.sizes) : null;
  return {
    splits: (w?.splits ?? []).map((candidate) => ({
      id: candidate.id,
      tabIds: candidate.tabIds.slice(),
      sizes: candidate.sizes.slice(),
    })),
    visible:
      w && group && layout
        ? {
            id: group.id,
            focusedTabId: w.activeTabId ?? "",
            panes: layout.panes,
            dividers: layout.dividers,
          }
        : null,
  };
}

/** Whether `id` (default: the active tab) can be split, and whether it already is. */
export function getBrowserTabSplitStatus(id = getTab()?.id): {
  split: boolean;
  canSplit: boolean;
} {
  const tab = findTab(id);
  return {
    split: Boolean(splitOf(tab)),
    canSplit: Boolean(
      tab &&
      canSplitTab(tab) &&
      (splitOf(tab) || splitCandidates(tab).length > 0),
    ),
  };
}

// ---------------------------------------------------------------------------
// Spaces (shared/spaces.ts has the model; spaces-store.ts the definitions; spaces-ipc.ts the UI).
// Every tab carries a space id and each window shows one Space: the sidebar, Cmd+1..9, tab cycling,
// "close other tabs" and the palette's tab list only see that Space. With Spaces off every tab is
// in Default, so all of this is the identity.

const SPACE_SWIPE_ID_BASE = 2_000_000_000;

/** Per window in the session file; null while everything is in Default (so the file is unchanged). */
function encodeWindowSpaces(
  w: BrowserWindowState,
  kept: readonly BrowserTab[],
): SavedWindowSpaces | null {
  if (!spacesEnabled()) return null;
  const tabSpaces = kept.map((tab) => tab.spaceId);
  const spaceActiveTabs: Record<string, number> = {};
  for (const [spaceId, tabId] of w.spaceActiveTabs) {
    const index = kept.findIndex((tab) => tab.id === tabId);
    if (index >= 0 && kept[index]!.spaceId === spaceId)
      spaceActiveTabs[spaceId] = index;
  }
  if (
    tabSpaces.every((id) => id === DEFAULT_SPACE_ID) &&
    w.activeSpaceId === DEFAULT_SPACE_ID
  )
    return null;
  return {
    tabSpaces,
    activeSpace: w.activeSpaceId,
    ...(Object.keys(spaceActiveTabs).length > 0 ? { spaceActiveTabs } : {}),
  };
}

export function getBrowserSpacesSnapshot(
  w = currentWindowState(),
): SpacesSnapshot {
  const settings = getSpacesSettings();
  const tabCounts: Record<string, number> = {};
  for (const tab of w?.tabs ?? [])
    tabCounts[tab.spaceId] = (tabCounts[tab.spaceId] ?? 0) + 1;
  return {
    // Private windows have no Spaces.
    enabled: settings.enabled && !w?.isPrivate,
    spaces: settings.spaces,
    activeSpaceId: w?.activeSpaceId ?? DEFAULT_SPACE_ID,
    tabCounts,
  };
}

function publishSpaces(w: BrowserWindowState): void {
  if (!isLiveWindow(w)) return;
  sendToWindowRenderers(
    w.window,
    "browser:spaces",
    getBrowserSpacesSnapshot(w),
  );
}

export function publishBrowserSpaces(): void {
  for (const w of windowStates) publishSpaces(w);
}

/** Show `spaceId` in a window: its last active tab, its first tab, or a fresh New Tab. */
function switchSpaceIn(
  w: BrowserWindowState | undefined,
  spaceId: string,
): boolean {
  if (!isLiveWindow(w) || w.isPrivate || !spacesEnabled() || !getSpace(spaceId))
    return false;
  if (w.activeSpaceId === spaceId && activeTabOf(w)?.spaceId === spaceId)
    return true;
  const remembered = findTab(w.spaceActiveTabs.get(spaceId));
  const target =
    remembered && remembered.win === w && remembered.spaceId === spaceId
      ? remembered
      : tabsInSidebarOrder({
          ...w,
          activeSpaceId: spaceId,
        } as BrowserWindowState)[0];
  if (target) activateTabInternal(target.id);
  else
    createTab(
      undefined,
      selectedSearchEngine,
      true,
      false,
      false,
      false,
      undefined,
      undefined,
      false,
      false,
      w,
      spaceId,
    );
  publishSpaces(w);
  persistOpenTabs();
  return true;
}

export function switchBrowserSpace(
  spaceId: string,
  window?: BaseWindow,
): boolean {
  return switchSpaceIn(
    window ? windowStateFor(window) : currentWindowState(),
    spaceId,
  );
}

/** Next/previous Space (swipe, palette), no wrapping. */
export function cycleBrowserSpace(
  offset: number,
  window?: BaseWindow,
): boolean {
  const w = window ? windowStateFor(window) : currentWindowState();
  if (!w) return false;
  const next = adjacentSpaceId(getSpacesSettings(), w.activeSpaceId, offset);
  return next ? switchSpaceIn(w, next) : false;
}

/** Ctrl+1..9 (macOS) / Ctrl+Shift+1..9: the Space at that position. */
export function selectBrowserSpaceByNumber(number: number): boolean {
  const id = spaceIdAtNumber(getSpacesSettings(), number);
  return id ? switchBrowserSpace(id) : false;
}

/** Tabs whose page runs in the wrong session after a partition change get a fresh view (reloads from the URL). */
function resyncTabSessions(): void {
  for (const w of windowStates) {
    for (const tab of w.tabs) {
      if (
        tab.isPrivate ||
        !tab.view ||
        tab.view.webContents.isDestroyed() ||
        tab.pdfEditor
      )
        continue;
      if (tab.view.webContents.session === pageSessionForTab(tab)) continue;
      tab.lastUrl = currentUrl(tab);
      tab.pendingUrl = tab.lastUrl;
      disposeTabView(tab);
      if (isTabOnScreen(tab)) ensureTabLoaded(tab);
    }
    applyTabBounds(w);
    publishState(w);
  }
}

/** A Space's partition / proxy choice changed (spaces-ipc.ts): move its tabs onto the right session. */
export function applyBrowserSpaceSessions(): void {
  resyncTabSessions();
  publishBrowserSpaces();
  persistOpenTabs();
}

/**
 * Move a tab (with its split partner) into another Space of the same window. You stay where you
 * are; the tab is waiting there. Between partitions the page can't keep running (a page can't
 * change session), so it reloads from its URL in the new Space's session.
 */
export function moveBrowserTabToSpace(id: string, spaceId: string): boolean {
  const tab = findTab(id);
  if (
    !tab ||
    !spacesEnabled() ||
    tab.win.isPrivate ||
    !getSpace(spaceId) ||
    tab.spaceId === spaceId
  )
    return false;
  const w = tab.win;
  const fromSpace = tab.spaceId;
  const group = splitOf(tab);
  const members = group
    ? group.tabIds
        .map((memberId) => findTab(memberId))
        .filter((member): member is BrowserTab => member?.win === w)
    : [tab];
  const crossesPartition =
    partitionForSpaceId(spaceId) !== partitionForSpaceId(fromSpace);
  // Extension pages need the profile session; an unsaved PDF has to be dealt with first.
  if (
    crossesPartition &&
    members.some((member) => member.extensionPageOrigin && !member.isPrivate)
  )
    return false;
  if (
    crossesPartition &&
    members.some(
      (member) =>
        member.pdfEditor && !allowLeavingPdfEditor(member, "Move to Space"),
    )
  )
    return false;
  const activeMoves = members.some((member) => member.id === w.activeTabId);
  const firstIndex = Math.min(
    ...members.map((member) => w.tabs.indexOf(member)),
  );
  for (const member of members) w.tabs.splice(w.tabs.indexOf(member), 1);
  w.tabs.push(...members);
  for (const member of members) {
    member.spaceId = spaceId;
    member.groupId = null;
    if (
      !member.isPrivate &&
      member.view &&
      !member.view.webContents.isDestroyed() &&
      member.view.webContents.session !== pageSessionForTab(member)
    ) {
      member.lastUrl = currentUrl(member);
      member.pendingUrl = member.lastUrl;
      member.pdfEditor = null;
      disposeTabView(member);
    }
  }
  w.spaceActiveTabs.set(
    spaceId,
    activeMoves && w.activeTabId ? w.activeTabId : tab.id,
  );
  if (activeMoves) {
    const replacement = neighbourInSpace(w.tabs, firstIndex, fromSpace);
    if (replacement) activateTabInternal(replacement.id);
    else
      createTab(
        undefined,
        selectedSearchEngine,
        true,
        false,
        false,
        false,
        undefined,
        undefined,
        false,
        false,
        w,
        fromSpace,
      );
    for (const member of members) markTabInactive(member);
  }
  applyTabBounds(w);
  publishState(w);
  publishSpaces(w);
  persistOpenTabs();
  return true;
}

/** Tab context menu: "Move to Space ▸" (only while Spaces are on). */
function spaceTabMenuItems(tab: BrowserTab): MenuItemConstructorOptions[] {
  const settings = getSpacesSettings();
  if (!settings.enabled || tab.win.isPrivate || settings.spaces.length < 2)
    return [];
  return [
    {
      label: splitOf(tab) ? "Move Split to Space" : "Move to Space",
      submenu: settings.spaces.map((space): MenuItemConstructorOptions => ({
        label: `${space.icon ? `${space.icon} ` : ""}${space.name}`,
        type: "checkbox",
        checked: space.id === tab.spaceId,
        enabled: space.id !== tab.spaceId,
        click: () => {
          moveBrowserTabToSpace(tab.id, space.id);
        },
      })),
    },
  ];
}

/** Tabs of a Space in every window (delete asks before closing them). */
export function countBrowserTabsInSpace(spaceId: string): number {
  return allTabs().filter(
    (tab) => tab.spaceId === spaceId && !tab.win.isPrivate,
  ).length;
}

/** Tabs outside Default in every window (turning Spaces off moves them into Default). */
export function countBrowserTabsOutsideDefaultSpace(): number {
  return allTabs().filter((tab) => tab.spaceId !== DEFAULT_SPACE_ID).length;
}

/**
 * Delete a Space after the user confirmed (spaces-ipc.ts): windows showing it move to a neighbour,
 * its tabs close (not onto Reopen Closed Tab), the definition goes and a separate partition's
 * data is wiped.
 */
export function deleteBrowserSpace(spaceId: string): boolean {
  const settings = getSpacesSettings();
  const space = getSpace(spaceId);
  if (!space || spaceId === DEFAULT_SPACE_ID) return false;
  const partition = partitionForSpaceId(spaceId);
  const fallback =
    adjacentSpaceId(settings, spaceId, -1) ??
    adjacentSpaceId(settings, spaceId, 1) ??
    DEFAULT_SPACE_ID;
  for (const w of [...windowStates]) {
    if (w.activeSpaceId === spaceId) switchSpaceIn(w, fallback);
    for (const tab of spaceTabsOf(w, spaceId)) closeBrowserTab(tab.id, false);
    w.spaceActiveTabs.delete(spaceId);
  }
  // A refused close (unsaved PDF edits) keeps the tab: it moves to Default instead of vanishing.
  for (const tab of allTabs())
    if (tab.spaceId === spaceId) tab.spaceId = DEFAULT_SPACE_ID;
  saveSpacesSettings(removeSpace(getSpacesSettings(), spaceId));
  if (partition !== BROWSER_SESSION_PARTITION) {
    forgetSessionCookieSnapshot(partition);
    void clearPageSessionData(partition);
  }
  resyncTabSessions();
  publishBrowserSpaces();
  persistOpenTabs();
  return true;
}

/**
 * "Enable Spaces" off (after the confirm in spaces-ipc.ts): every tab in every window moves into
 * Default (tabs from Spaces with separate logins reload in the profile session) and windows show
 * Default. The Space definitions are kept, empty, for when Spaces are turned back on.
 */
export function mergeAllSpacesIntoDefault(): void {
  for (const w of windowStates) {
    for (const tab of w.tabs) tab.spaceId = DEFAULT_SPACE_ID;
    w.activeSpaceId = DEFAULT_SPACE_ID;
    w.spaceActiveTabs.clear();
  }
}

/** Two-finger swipe over the sidebar steps through Spaces (macOS native swipe module). */
function sidebarSwipeId(
  w: BrowserWindowState,
  request: MacTrackpadSwipeBeginRequest,
): number | undefined {
  if (!spacesEnabled() || w.isPrivate || getSpacesSettings().spaces.length < 2)
    return undefined;
  if (!Number.isFinite(request.x) || !Number.isFinite(request.y))
    return undefined;
  const chrome = getBrowserChromeState(w.window);
  if (chrome.sidebarMode !== "tabs") return undefined;
  const overSidebar =
    request.x < w.browserBounds.x ||
    (chrome.sidebarHovered && request.x < chrome.sidebarWidth);
  return overSidebar
    ? SPACE_SWIPE_ID_BASE + windowStates.indexOf(w)
    : undefined;
}

function finishSidebarSwipe(
  contentsId: number,
  direction: MacTrackpadSwipeDirection,
  committed: boolean,
): boolean {
  if (contentsId < SPACE_SWIPE_ID_BASE) return false;
  const w = windowStates[contentsId - SPACE_SWIPE_ID_BASE];
  // Content follows the fingers, like pages: swipe right = the Space to the left.
  if (committed && w)
    cycleBrowserSpace(direction === "back" ? -1 : 1, w.window);
  return true;
}

// ---------------------------------------------------------------------------
// Tab groups (shared/tab-groups.ts has the rules; tab-groups-ipc.ts the IPC and the header menu).
// Groups are per window and work the same with Spaces on or off.

/** Enforce the grouping rules on a window: contiguous runs, no pinned tabs, splits in one group, one Space. */
function keepTabGroupsTogether(w: BrowserWindowState): void {
  if (w.groups.length === 0 && w.tabs.every((tab) => !tab.groupId)) return;
  const result = normalizeTabGroups(
    w.tabs.map((tab) => ({
      id: tab.id,
      groupId: tab.groupId,
      pinned: tab.pinned,
      spaceId: tab.spaceId,
      splitId: splitOf(tab)?.id ?? null,
    })),
    w.groups,
  );
  for (const tab of w.tabs) tab.groupId = result.groupOf.get(tab.id) ?? null;
  w.groups = result.groups;
  if (result.order.every((id, index) => w.tabs[index]?.id === id)) return;
  const byId = new Map(w.tabs.map((tab) => [tab.id, tab]));
  w.tabs.splice(0, w.tabs.length, ...result.order.map((id) => byId.get(id)!));
}

function groupById(
  w: BrowserWindowState | undefined,
  groupId: string | null | undefined,
): TabGroup | undefined {
  return w && groupId
    ? w.groups.find((group) => group.id === groupId)
    : undefined;
}

/** The window a group is in (group ids are unique across windows). */
function windowOfGroup(groupId: string): BrowserWindowState | undefined {
  return windowStates.find((w) =>
    w.groups.some((group) => group.id === groupId),
  );
}

function groupMembers(w: BrowserWindowState, groupId: string): BrowserTab[] {
  return w.tabs.filter((tab) => tab.groupId === groupId);
}

/** Tabs `ids` plus their split partners, unpinned, in one window and Space (the first tab's). */
function groupableTabs(ids: readonly string[]): BrowserTab[] {
  const first = findTab(ids[0]);
  if (!first) return [];
  const picked = new Set<BrowserTab>();
  for (const id of ids) {
    const tab = findTab(id);
    if (
      !tab ||
      tab.win !== first.win ||
      tab.spaceId !== first.spaceId ||
      tab.pinned
    )
      continue;
    const split = splitOf(tab);
    for (const member of split
      ? split.tabIds.map((memberId) => findTab(memberId))
      : [tab])
      if (member && !member.pinned) picked.add(member);
  }
  return first.win.tabs.filter((tab) => picked.has(tab));
}

function afterGroupChange(w: BrowserWindowState): void {
  keepTabGroupsTogether(w);
  applyTabBounds(w);
  publishState(w);
  persistOpenTabs();
}

/** New group from tabs (the first tab's position); returns the group id. */
export function createBrowserTabGroup(
  ids: readonly string[],
  input: { name?: unknown; color?: unknown } = {},
): string | null {
  const tabs = groupableTabs(ids);
  const first = tabs[0];
  if (!first) return null;
  const w = first.win;
  const group = createTabGroup(randomUUID(), w.groups, input);
  w.groups.push(group);
  // Gather the members right where the first one is.
  const at = w.tabs.indexOf(first);
  for (const tab of tabs) w.tabs.splice(w.tabs.indexOf(tab), 1);
  w.tabs.splice(Math.min(at, w.tabs.length), 0, ...tabs);
  for (const tab of tabs) tab.groupId = group.id;
  afterGroupChange(w);
  return group.id;
}

/** Add tabs to a group (they move to its end). */
export function addBrowserTabsToGroup(
  ids: readonly string[],
  groupId: string,
): boolean {
  const w = windowOfGroup(groupId);
  const members = w ? groupMembers(w, groupId) : [];
  if (!w || members.length === 0) return false;
  const tabs = groupableTabs(ids).filter(
    (tab) =>
      tab.win === w &&
      tab.spaceId === members[0]!.spaceId &&
      tab.groupId !== groupId,
  );
  if (tabs.length === 0) return false;
  for (const tab of tabs) w.tabs.splice(w.tabs.indexOf(tab), 1);
  const last = w.tabs.indexOf(members[members.length - 1]!);
  w.tabs.splice(last + 1, 0, ...tabs);
  for (const tab of tabs) tab.groupId = groupId;
  afterGroupChange(w);
  return true;
}

/** Take tabs out of their group; they go just after it so the group stays one run. */
export function removeBrowserTabsFromGroup(ids: readonly string[]): boolean {
  const tabs = groupableTabs(ids).filter((tab) => tab.groupId);
  const w = tabs[0]?.win;
  if (!w) return false;
  for (const tab of tabs) {
    const groupId = tab.groupId!;
    tab.groupId = null;
    const rest = groupMembers(w, groupId);
    const last = rest[rest.length - 1];
    if (last && w.tabs.indexOf(last) > w.tabs.indexOf(tab)) {
      w.tabs.splice(w.tabs.indexOf(tab), 1);
      w.tabs.splice(w.tabs.indexOf(last) + 1, 0, tab);
    }
  }
  afterGroupChange(w);
  return true;
}

/** Rename / recolour / collapse. Collapsing the group that holds the active tab moves you to a tab outside it. */
export function updateBrowserTabGroup(
  groupId: string,
  patch: { name?: unknown; color?: unknown; collapsed?: unknown },
): boolean {
  const w = windowOfGroup(groupId);
  const group = groupById(w, groupId);
  if (!w || !group) return false;
  const next = updateTabGroup(group, patch);
  w.groups = w.groups.map((candidate) =>
    candidate === group ? next : candidate,
  );
  if (next.collapsed && !group.collapsed) {
    const active = activeTabOf(w);
    if (active?.groupId === groupId) {
      // Like Chrome: the next tab outside the group in this Space, or a New Tab.
      const tabs = spaceTabsOf(w, active.spaceId).filter((tab) => !tab.pinned);
      const at = tabs.indexOf(active);
      const outside = [
        ...tabs.slice(at + 1),
        ...tabs.slice(0, at).reverse(),
      ].find((tab) => tab.groupId !== groupId);
      if (outside) activateTabInternal(outside.id);
      else
        createTab(
          undefined,
          selectedSearchEngine,
          true,
          false,
          false,
          false,
          undefined,
          undefined,
          false,
          false,
          w,
          active.spaceId,
        );
      // Activating a tab expands its group; this one stays collapsed.
      const still = groupById(w, groupId);
      if (still) still.collapsed = true;
    }
  }
  afterGroupChange(w);
  return true;
}

export function toggleBrowserTabGroupCollapsed(groupId: string): boolean {
  const group = groupById(windowOfGroup(groupId), groupId);
  return group
    ? updateBrowserTabGroup(groupId, { collapsed: !group.collapsed })
    : false;
}

/** Ungroup: the tabs stay where they are. */
export function ungroupBrowserTabGroup(groupId: string): boolean {
  const w = windowOfGroup(groupId);
  if (!w) return false;
  for (const tab of groupMembers(w, groupId)) tab.groupId = null;
  w.groups = w.groups.filter((group) => group.id !== groupId);
  afterGroupChange(w);
  return true;
}

/** Close every tab in the group (the caller confirms when it's more than one). */
export function closeBrowserTabGroup(groupId: string): boolean {
  const w = windowOfGroup(groupId);
  if (!w) return false;
  for (const tab of groupMembers(w, groupId)) closeBrowserTab(tab.id);
  return true;
}

/** New Tab at the end of the group, in its Space. */
export function newBrowserTabInGroup(groupId: string): string | null {
  const w = windowOfGroup(groupId);
  const members = w ? groupMembers(w, groupId) : [];
  const last = members[members.length - 1];
  if (!w || !last) return null;
  const id = createTab(
    undefined,
    selectedSearchEngine,
    true,
    false,
    false,
    false,
    undefined,
    w.tabs.indexOf(last) + 1,
    false,
    false,
    w,
    last.spaceId,
  );
  const tab = findTab(id);
  if (tab) {
    tab.groupId = groupId;
    afterGroupChange(w);
  }
  return id;
}

/** Drag a group header: the whole group lands before `beforeId` (never inside another group or split). */
export function moveBrowserTabGroup(
  groupId: string,
  beforeId: string | null,
): boolean {
  const w = windowOfGroup(groupId);
  if (!w) return false;
  const before = beforeId ? findTab(beforeId) : undefined;
  if (before && before.win !== w)
    return moveBrowserTabGroupToWindow(groupId, before.win.window);
  const members = groupMembers(w, groupId);
  if (members.length === 0 || (before && before.groupId === groupId))
    return false;
  const orderBefore = w.tabs.map((tab) => tab.id).join("|");
  for (const tab of members) w.tabs.splice(w.tabs.indexOf(tab), 1);
  // Snap to the start of whatever group / split `before` is in.
  let anchor = before;
  if (anchor?.groupId)
    anchor = w.tabs.find((tab) => tab.groupId === anchor!.groupId);
  const split = splitOf(anchor);
  if (split)
    anchor = w.tabs.find((tab) => split.tabIds.includes(tab.id)) ?? anchor;
  let at = anchor ? w.tabs.indexOf(anchor) : -1;
  if (at < 0) at = w.tabs.length;
  w.tabs.splice(at, 0, ...members);
  if (w.tabs.map((tab) => tab.id).join("|") === orderBefore) return false;
  afterGroupChange(w);
  return true;
}

/** Move a whole group (its splits too) into another window, or a new one when `target` is null. */
export function moveBrowserTabGroupToWindow(
  groupId: string,
  target: BaseWindow | null,
  position?: { x: number; y: number },
): boolean {
  const from = windowOfGroup(groupId);
  const group = groupById(from, groupId);
  if (!from || !group) return false;
  const members = groupMembers(from, groupId);
  if (
    members.length === 0 ||
    members.some((tab) => !canMoveTabTo(tab, windowStateFor(target) ?? from))
  )
    return false;
  const focus =
    members.find((tab) => tab.id === from.activeTabId) ?? members[0]!;
  let to: BrowserWindowState | undefined;
  if (target) {
    to = windowStateFor(target);
    if (!isLiveWindow(to) || to === from) return false;
  } else {
    // Something has to stay behind in the old window.
    if (from.tabs.length <= members.length || !browserWindowFactory)
      return false;
    let size: { width: number; height: number } | undefined;
    try {
      const [width = 0, height = 0] = from.window.getSize();
      if (width > 0 && height > 0) size = { width, height };
    } catch {
      // Default size.
    }
    const created = browserWindowFactory({
      private: from.isPrivate,
      adoptTabId: members[0]!.id,
      position,
      size,
    });
    to = created ? windowStateFor(created) : undefined;
    if (!to) return false;
  }
  for (const tab of members)
    if (tab.win !== to) moveTabsWithSplit(tab, to, null);
  const moved = { ...group };
  to.groups = [
    ...to.groups.filter((candidate) => candidate.id !== groupId),
    moved,
  ];
  from.groups = from.groups.filter((candidate) => candidate.id !== groupId);
  for (const tab of members) if (tab.win === to) tab.groupId = groupId;
  activateTabInternal(focus.id);
  afterGroupChange(to);
  publishState(from);
  if (!to.window.isDestroyed()) to.window.focus();
  return true;
}

/** A group header drag ended outside the list: another window under the pointer, else a new window. */
export function dropBrowserTabGroupOutside(groupId: string): boolean {
  const from = windowOfGroup(groupId);
  if (!from) return false;
  const point = screen.getCursorScreenPoint();
  const contains = (window: BaseWindow): boolean => {
    if (window.isDestroyed() || window.isMinimized()) return false;
    const bounds = window.getBounds();
    return (
      point.x >= bounds.x &&
      point.y >= bounds.y &&
      point.x < bounds.x + bounds.width &&
      point.y < bounds.y + bounds.height
    );
  };
  if (contains(from.window)) return false;
  const target = windowStates.find(
    (w) => w !== from && !w.mini && isLiveWindow(w) && contains(w.window),
  );
  if (target) return moveBrowserTabGroupToWindow(groupId, target.window);
  return moveBrowserTabGroupToWindow(groupId, null, {
    x: Math.round(point.x - 80),
    y: Math.round(point.y - 20),
  });
}

/** Groups of the current window's Space, for the palette ("Add Tab to Group: …"). */
export function listBrowserTabGroups(w = currentWindowState()): {
  id: string;
  label: string;
  color: string;
  collapsed: boolean;
  count: number;
}[] {
  if (!w) return [];
  const visible = new Set(spaceTabsOf(w).map((tab) => tab.groupId));
  return w.groups
    .filter((group) => visible.has(group.id))
    .map((group) => ({
      id: group.id,
      label: tabGroupLabel(group),
      color: group.color,
      collapsed: group.collapsed,
      count: groupMembers(w, group.id).length,
    }));
}

/** The active tab's group id (palette commands act on it). */
export function activeBrowserTabGroupId(): string | null {
  return activeTabOf(currentWindowState())?.groupId ?? null;
}

/** The window a tab is in (tab-selection.ts moves a selection into one new window). */
export function browserWindowOfTab(id: string): BaseWindow | null {
  return findTab(id)?.win.window ?? null;
}

interface TabSelectionHooks {
  /** Right-click on tab `id`: show the multi-select menu and return true, or false for the normal tab menu. */
  showMenu: (id: string, window: BaseWindow) => boolean;
  /** Cmd/Ctrl+G: group the selection and return true, or false to leave the key to Find Next. */
  groupShortcut: () => boolean;
}
let tabSelectionHooks: TabSelectionHooks | null = null;
/** tab-selection.ts owns the sidebar multi-select (its state lives in the renderer). */
export function setTabSelectionHooks(hooks: TabSelectionHooks | null): void {
  tabSelectionHooks = hooks;
}

type TabGroupHeaderMenuHook = (groupId: string) => MenuItemConstructorOptions[];
let groupHeaderMenuHook: TabGroupHeaderMenuHook | null = null;
/** tab-groups-ipc.ts supplies the rename / close-with-confirm items (they need the renderer and dialogs). */
export function setTabGroupMenuHook(hook: TabGroupHeaderMenuHook | null): void {
  groupHeaderMenuHook = hook;
}

/** Tab context menu: Add to New Group / Add to Group ▸ / Remove from Group. */
function groupTabMenuItems(tab: BrowserTab): MenuItemConstructorOptions[] {
  if (tab.pinned) return [];
  const w = tab.win;
  const others = listBrowserTabGroups(w).filter(
    (group) =>
      group.id !== tab.groupId &&
      windowOfGroup(group.id) === w &&
      groupMembers(w, group.id)[0]?.spaceId === tab.spaceId,
  );
  return [
    {
      label: "Add Tab to New Group",
      click: () => {
        createBrowserTabGroup([tab.id]);
      },
    },
    ...(others.length > 0
      ? [
          {
            label: "Add Tab to Group",
            submenu: others.map((group): MenuItemConstructorOptions => ({
              label: `${group.label} (${group.count})`,
              click: () => {
                addBrowserTabsToGroup([tab.id], group.id);
              },
            })),
          },
        ]
      : []),
    ...(tab.groupId
      ? [
          {
            label: "Remove from Group",
            click: () => {
              removeBrowserTabsFromGroup([tab.id]);
            },
          },
        ]
      : []),
    { type: "separator" as const },
  ];
}

/** Right-click on a group header. */
export function showBrowserTabGroupMenu(groupId: string): boolean {
  const w = windowOfGroup(groupId);
  const group = groupById(w, groupId);
  if (!w || !group) return false;
  const others = windowStates.filter(
    (candidate) =>
      candidate !== w &&
      !candidate.mini &&
      isLiveWindow(candidate) &&
      !candidate.isPrivate === !w.isPrivate,
  );
  const items: MenuItemConstructorOptions[] = [
    ...(groupHeaderMenuHook?.(groupId) ?? []),
    {
      label: "Colour",
      submenu: TAB_GROUP_COLORS.map((color): MenuItemConstructorOptions => ({
        label: color[0]!.toUpperCase() + color.slice(1),
        type: "checkbox",
        checked: group.color === color,
        click: () => {
          updateBrowserTabGroup(groupId, { color });
        },
      })),
    },
    {
      label: group.collapsed ? "Expand Group" : "Collapse Group",
      click: () => {
        toggleBrowserTabGroupCollapsed(groupId);
      },
    },
    {
      label: "New Tab in Group",
      click: () => {
        newBrowserTabInGroup(groupId);
      },
    },
    { type: "separator" },
    {
      label: "Ungroup",
      click: () => {
        ungroupBrowserTabGroup(groupId);
      },
    },
    {
      label: "Move Group to New Window",
      enabled: w.tabs.length > groupMembers(w, groupId).length,
      click: () => {
        moveBrowserTabGroupToWindow(groupId, null);
      },
    },
    ...others.map((candidate): MenuItemConstructorOptions => ({
      label: `Move Group to ${browserWindowLabel(candidate.window)}`,
      click: () => {
        moveBrowserTabGroupToWindow(groupId, candidate.window);
      },
    })),
  ];
  Menu.buildFromTemplate(items).popup({ window: w.window });
  return true;
}
