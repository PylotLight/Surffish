// Namespace import: browser-shell is loaded by plain bun unit tests, where 'electron' is just a
// path string and a named value import would fail to link.
import * as electron from "electron";
import type {
  BaseWindow,
  WebContents,
  WebContentsView,
  WebFrameMain,
} from "electron";
import { capturePageWithin } from "./capture-page";
import type {
  BrowserChromeMetrics,
  BrowserChromeState,
  BrowserSidebarMode,
} from "../shared/types";
import {
  DEFAULT_SIDEBAR_WIDTH,
  normalizeSidebarWidth,
} from "../shared/persistence";
import {
  browserFrameGroundArgb,
  browserFrameIsGlass,
  FRAME_TRANSPARENCY_DEFAULT,
  frameTransparencyAllowsGlass,
  normalizeFrameTransparency,
  sidebarCardMaxWidth,
  sidebarHoverCardArgb,
  sidebarRailWidthForState,
  SIDEBAR_FLOAT,
} from "../shared/sidebar-card";
import {
  POPOVER_DISMISS_CHANNEL,
  sidebarModeAfterTabSwitch,
  surfacePressDismissReason,
  windowBlurDismissesPopovers,
  type PopoverDismissReason,
  type ToolbarPopoverState,
} from "../shared/popover-dismiss";
import {
  pageFrameLeft,
  pageSlideOffset,
  type SidebarPushStyle,
} from "../shared/page-view-bounds";
import {
  DEFAULT_SIDEBAR_PAGE_MODE,
  sidebarPushesPageForMode,
  sidebarPushStyleForMode,
  type SidebarPageMode,
} from "../shared/sidebar-backdrop";
import {
  trackPageFullScreen,
  type PageFullScreenTracker,
} from "./page-fullscreen";
import { isAuthorizedShellIpcSender } from "./renderer-security";
import { bindContentsToWindow, currentBrowserWindow } from "./window-scope";
import {
  SidebarOverlayMotion,
  type SidebarMotionFrame,
} from "./sidebar-motion";
import { SidebarRevealGuard } from "./sidebar-reveal-guard";
import {
  getShelfFrameRight,
  handleShelfPageMouse,
  setShelfLayoutInvalidator,
  setShelfToolbarViewResolver,
  syncShelfLayout,
} from "./shelf";

const REVEAL_WIDTH = 14;
const REVEAL_DELAY_MS = 180;
const PAGE_EXIT_DELAY_MS = 160;
const SIDEBAR_MODES: ReadonlySet<BrowserSidebarMode> = new Set([
  "tabs",
  "history",
  "settings",
  "connection",
  "newtab",
  "integrations",
  "network",
  "site",
  "downloads",
  "privacy",
  "diagnostics",
  "bookmarks",
  "watchers",
  "feeds",
  "readaloud",
]);

const DEFAULT_CHROME_STATE: BrowserChromeState = {
  sidebarMode: "tabs",
  sidebarPinned: false,
  sidebarHovered: false,
  sidebarFocused: false,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  sidebarResizing: false,
};

export interface BrowserShellViews {
  content: WebContentsView;
  toolbar: WebContentsView;
  sidebar: WebContentsView;
}

type BrowserShellLayoutSync = (
  width: number,
  height: number,
  overlayMode: boolean,
  window: BaseWindow,
  /** Where the browser frame's left side ends for live pages, null for no frame (shared/page-view-bounds.ts). */
  frameLeft: number | null,
  /** Window fullscreen (native or a page's HTML fullscreen): the live page fills the whole window. */
  contentOnly: boolean,
  /** Where the browser frame's right side ends for live pages (docked shelf width, 0 when none). */
  frameRight?: number,
) => void;

/** One window's shell: its three renderer surfaces and the chrome (sidebar/toolbar) state they share. */
interface ShellState {
  window: BaseWindow;
  views: BrowserShellViews;
  renderers: Map<WebContents, string>;
  chromeState: BrowserChromeState;
  toolbarMetrics: BrowserChromeMetrics;
  activePageIsLocalNewTab: boolean;
  revealTimer: ReturnType<typeof setTimeout> | null;
  pageExitTimer: ReturnType<typeof setTimeout> | null;
  syncPageBounds: BrowserShellLayoutSync | null;
  layoutScheduled: boolean;
  scheduleLayout: () => void;
  /** Slides the overlay sidebar view along one open/close timeline (sidebar-motion.ts). */
  sidebarMotion: SidebarOverlayMotion;
  lastOverlayMode: boolean | null;
  sidebarOverlayShown: boolean;
  /** The window root's frame surface as last set (diffed: layout runs on every chrome change). */
  frameGround: string | null;
  /** Private window: the frame takes the private surface colour (window.ts sets it at creation). */
  framePrivate: boolean;
  /** The frame is macOS glass right now (vibrancy under a tint), else the opaque surface. */
  frameGlass: boolean;
  /**
   * The tab list's hover panel is a floating card right now (not docked, live pages, framed): the
   * overlay view is one SIDEBAR_FLOAT gap wider and the card stands that gap off every frame edge.
   */
  sidebarFloating: boolean;
  /**
   * The tab list's hover panel pushes the page card aside instead of floating over it (Settings →
   * Appearance → Sidebar pushes page; live pages, framed, not docked). The panel is then part of
   * the frame like the docked one (no tint, blur or shadow of its own) and the page card's left
   * edge follows the panel's edge while its right edge stays (the page resizes beside it).
   */
  sidebarPushing: boolean;
  /** Where the browser frame's left side ends for live pages (pageFrameLeft), as last laid out. */
  frameLeft: number | null;
  /** The page card's slide as last sent to browser.ts (px right of its frame position). */
  pageSlide: number;
  /** The open push the page card holds its width at while the panel moves; null at rest. */
  pageSlideHold: number | null;
  /** Whether the sidebar was last laid out docked (pinned open beside the page), for the backdrop. */
  sidebarDocked: boolean | null;
  /** Native app fullscreen, distinct from a site requesting HTML fullscreen. */
  nativeFullscreen: boolean;
  /** A page requested HTML fullscreen (for example, a video player's fullscreen action). */
  htmlFullscreen: boolean;
  /** Light-dismiss listeners (window blur, presses on the sidebar view), kept to remove on detach. */
  dismissOnBlur: () => void;
  dismissOnSidebarPress: (
    event: Electron.Event,
    mouseEvent: { type: string },
  ) => void;
  /** Last active tab main published for this window (a change closes the History panel, in order). */
  lastActiveTabId: string | null;
  /** When `lastActiveTabId` became the active tab (epoch ms), published as `BrowserState.activeTabSince`. */
  activeTabSince: number;
  /** Releases hover/focus/drag holds the renderer missed (sidebar-reveal-guard.ts). Null until attached. */
  revealGuard: SidebarRevealGuard | null;
  /** What the next layout is for, for the sidebar lock debug log. */
  layoutCause: string | null;
  /** The active page looks expanded: a video filled the window, whether through the
  // fullscreen API or a video stretched to cover the viewport (how X expands its
  // in-feed videos). The sidebar gets out of the way when this happens. */
  pageFullscreen: boolean;
  /** Watches the content view for an expanded video; stopped on window detach. Null until attached. */
  pageFullScreenTracker: PageFullScreenTracker;
}

export type SidebarOverlayEvent = "shown" | "hidden" | "prefetch";
let sidebarOverlayListener:
  ((window: BaseWindow, event: SidebarOverlayEvent) => void) | null = null;

/** sidebar-backdrop.ts: hear when the overlay sidebar opens/closes over a live page (and just before a hover reveal). */
export function setSidebarOverlayListener(
  listener: ((window: BaseWindow, event: SidebarOverlayEvent) => void) | null,
): void {
  sidebarOverlayListener = listener;
}

let sidebarMotionListener:
  | ((window: BaseWindow, progress: number, frame: SidebarMotionFrame) => void)
  | null = null;

let sidebarDockListener:
  ((window: BaseWindow, docked: boolean) => void) | null = null;

/**
 * sidebar-backdrop.ts: the sidebar became docked (pinned open beside the page card) or stopped
 * being docked, or the frame's look changed (glass on/off, the hover card floating or not). Docked,
 * the panel is part of the frame and lets the frame's ground show through, so the sidebar view's
 * own tint and blur drop away.
 */
export function setSidebarDockListener(
  listener: ((window: BaseWindow, docked: boolean) => void) | null,
): void {
  sidebarDockListener = listener;
}

/** window.ts: a private window's frame takes the private surface colour. */
export function setBrowserFramePrivate(
  window: BaseWindow,
  isPrivate: boolean,
): void {
  const shell = shells.get(window);
  if (!shell || shell.framePrivate === isPrivate) return;
  shell.framePrivate = isPrivate;
  shell.scheduleLayout();
}

/** Settings → Appearance → Sidebar layout mode (sidebar-backdrop.ts owns the setting and calls in). */
let sidebarPageMode: SidebarPageMode = DEFAULT_SIDEBAR_PAGE_MODE;

/** How a pushed page card moves (browser.ts reads it). Derived from the layout mode. */
export function getBrowserSidebarPushStyle(): SidebarPushStyle {
  return sidebarPushStyleForMode(sidebarPageMode);
}

/** Settings → Appearance → Sidebar layout changed: every window re-lays out (the hover panel floats or pushes, and how a pushed page makes room). Collapsed from the earlier 'pushes page' 'animation' select into one mode. */
export function setBrowserSidebarPageMode(value: SidebarPageMode): void {
  if (value === sidebarPageMode) return;
  sidebarPageMode = value;
  for (const shell of shells.values()) shell.scheduleLayout();
}

/** Settings → Appearance → Swipe slides page: whether a back/forward swipe moves the page too. */
let swipeSlidesPage = false;

export function getBrowserSwipeSlidesPage(): boolean {
  return swipeSlidesPage;
}

export function setBrowserSwipeSlidesPage(value: boolean): void {
  swipeSlidesPage = value;
}

type PageSlideListener = (
  window: BaseWindow,
  dx: number,
  motionWidthPush: number | null,
) => void;

let pageSlideListener: PageSlideListener | null = null;

/**
 * browser.ts: push the window's on-screen page card(s)' left edge `dx` px right of their frame
 * position, right edge kept (the hover panel pushing the page). Called once per motion frame.
 */
export function setPageSlideListener(listener: PageSlideListener | null): void {
  pageSlideListener = listener;
}

/** Follow the panel's edge with the page card (0 unless the hover panel pushes the page). */
function syncPageSlide(shell: ShellState): void {
  const dx = pageSlideOffset({
    pushing: shell.sidebarPushing,
    panelRight: shell.sidebarMotion.visibleRight,
    frameLeft: shell.frameLeft,
  });
  // Mid-motion, the push the open panel rests at: a resizing card holds that width (page-view-bounds).
  const hold =
    shell.sidebarMotion.moving && dx > 0
      ? pageSlideOffset({
          pushing: shell.sidebarPushing,
          panelRight: shell.sidebarMotion.openRight,
          frameLeft: shell.frameLeft,
        })
      : null;
  if (dx === shell.pageSlide && hold === shell.pageSlideHold) return;
  shell.pageSlide = dx;
  shell.pageSlideHold = hold;
  try {
    pageSlideListener?.(shell.window, dx, hold);
  } catch (error) {
    console.warn("Page slide listener failed:", error);
  }
}

/** Settings → Appearance → Frame transparency (sidebar-backdrop.ts owns the setting and calls in). */
let frameTransparency = FRAME_TRANSPARENCY_DEFAULT;

/** The Frame transparency changed: every window re-lays out and re-sets its root ground. */
export function setBrowserFrameTransparency(value: number): void {
  const next = normalizeFrameTransparency(value);
  if (next === frameTransparency) return;
  frameTransparency = next;
  for (const shell of shells.values()) shell.scheduleLayout();
}

/** Whether `window`'s frame is macOS glass right now (sidebar-backdrop.ts paints the hover card to match). */
export function isBrowserFrameGlass(window: BaseWindow): boolean {
  return shells.get(window)?.frameGlass === true;
}

/** The floating hover card's ground for `window`: its glass tint, or the opaque surface. */
export function getSidebarHoverCardColour(window: BaseWindow): string {
  const shell = shells.get(window);
  return sidebarHoverCardArgb({
    isPrivate: shell?.framePrivate === true,
    glass: shell?.frameGlass === true,
    transparency: frameTransparency,
  });
}

/** Whether `window`'s tab-list hover panel floats as its own card (see ShellState.sidebarFloating). */
export function isSidebarFloating(window: BaseWindow): boolean {
  return shells.get(window)?.sidebarFloating === true;
}

/** Whether `window`'s tab-list hover panel pushes the page aside (see ShellState.sidebarPushing). */
export function isSidebarPushing(window: BaseWindow): boolean {
  return shells.get(window)?.sidebarPushing === true;
}

/** Whether `window`'s sidebar is docked (pinned open beside the page card) right now. */
export function isSidebarDocked(window: BaseWindow): boolean {
  return shells.get(window)?.sidebarDocked === true;
}

/** sidebar-backdrop.ts: the overlay sidebar's open progress each frame (0 hidden … 1 open), for native shadow visibility. */
export function setSidebarMotionListener(
  listener:
    | ((
        window: BaseWindow,
        progress: number,
        frame: SidebarMotionFrame,
      ) => void)
    | null,
): void {
  sidebarMotionListener = listener;
}

function emitSidebarOverlay(
  shell: ShellState,
  event: SidebarOverlayEvent,
): void {
  try {
    sidebarOverlayListener?.(shell.window, event);
  } catch (error) {
    console.warn("Sidebar overlay listener failed:", error);
  }
}

const shells = new Map<BaseWindow, ShellState>();

/** The shell an implicit call is for: the given window, else the current one (sender / focused). */
const pageCovers = new WeakSet<BaseWindow>();
let pageCoverLostListener: ((window: BaseWindow) => void) | null = null;

/** wake-snapshot.ts: hear when a layout change (New Tab, a full panel) ends a page cover. */
export function setPageCoverLostListener(
  listener: ((window: BaseWindow) => void) | null,
): void {
  pageCoverLostListener = listener;
}

/**
 * Stretch the toolbar surface over the whole window (true) or give it back its own height
 * (false). Only while live pages show with the overlay surfaces; returns whether it covers now.
 */
export function setToolbarPageCover(
  window: BaseWindow,
  cover: boolean,
): boolean {
  const shell = shells.get(window);
  if (!shell || shell.window.isDestroyed()) return false;
  const covering = cover && shouldUseNativeOverlays(shell);
  if (covering === pageCovers.has(window)) return covering;
  if (covering) pageCovers.add(window);
  else pageCovers.delete(window);
  applyShellLayout(shell);
  return covering;
}

/** The window's toolbar surface while it is the visible overlay (live pages), else null. */
export function getOverlayToolbarContents(
  window: BaseWindow,
): WebContents | null {
  const shell = shells.get(window);
  if (!shell || !shouldUseNativeOverlays(shell)) return null;
  const contents = shell.views.toolbar.webContents;
  return contents.isDestroyed() ? null : contents;
}

/** macOS System Settings → Accessibility → Display → Reduce transparency. */
function prefersReducedTransparency(): boolean {
  try {
    return electron.nativeTheme?.prefersReducedTransparency === true;
  } catch {
    return false;
  }
}

/** The system appearance the window's vibrancy material follows. */
function systemUsesDarkColors(): boolean {
  try {
    return electron.nativeTheme?.shouldUseDarkColors !== false;
  } catch {
    return true;
  }
}

let themeWatched = false;
/**
 * Reduce Transparency or the appearance changed: every window's frame swaps between glass and
 * opaque, or between its dark and light glass wash.
 */
function watchFrameTheme(): void {
  if (themeWatched) return;
  const theme = electron.nativeTheme;
  if (!theme || typeof theme.on !== "function") return;
  themeWatched = true;
  theme.on("updated", () => {
    for (const shell of shells.values()) shell.scheduleLayout();
  });
}

function shellFor(window?: BaseWindow | null): ShellState | null {
  const target = window ?? currentBrowserWindow();
  const shell = target ? shells.get(target) : undefined;
  if (shell && !shell.window.isDestroyed()) return shell;
  // Before any window is registered as a browser window (tests, start-up), fall back to the only shell.
  if (!window && shells.size === 1) {
    const [only] = shells.values();
    if (only && !only.window.isDestroyed()) return only;
  }
  return null;
}

function shellForContents(contents: WebContents): ShellState | null {
  for (const shell of shells.values())
    if (shell.renderers.has(contents)) return shell;
  return null;
}

function scheduleShellLayout(shell: ShellState): void {
  if (shell.layoutScheduled) return;
  shell.layoutScheduled = true;
  setImmediate(() => {
    shell.layoutScheduled = false;
    applyShellLayout(shell);
  });
}

/** Keep native app fullscreen separate from page-requested HTML fullscreen. */
export function setNativeFullscreenState(
  window: BaseWindow,
  nativeFullscreen: boolean,
): void {
  const shell = shells.get(window);
  if (!shell || shell.nativeFullscreen === nativeFullscreen) return;
  shell.nativeFullscreen = nativeFullscreen;
  shell.scheduleLayout();
}

/** Keep page-requested HTML fullscreen separate from app/window fullscreen state. */
export function setHtmlFullscreenState(
  window: BaseWindow,
  htmlFullscreen: boolean,
): void {
  const shell = shells.get(window);
  if (!shell || shell.htmlFullscreen === htmlFullscreen) return;
  shell.htmlFullscreen = htmlFullscreen;
  shell.scheduleLayout();
}

function clearRevealTimer(shell: ShellState): void {
  if (shell.revealTimer) clearTimeout(shell.revealTimer);
  shell.revealTimer = null;
}

function clearPageExitTimer(shell: ShellState): void {
  if (shell.pageExitTimer) clearTimeout(shell.pageExitTimer);
  shell.pageExitTimer = null;
}

function clearPointerTimers(shell: ShellState): void {
  clearRevealTimer(shell);
  clearPageExitTimer(shell);
}

function isSidebarVisible(shell: ShellState): boolean {
  const { chromeState } = shell;
  return (
    chromeState.sidebarPinned ||
    chromeState.sidebarHovered ||
    chromeState.sidebarFocused ||
    chromeState.sidebarMode !== "tabs"
  );
}

function isFullPanelMode(shell: ShellState): boolean {
  return (
    shell.chromeState.sidebarMode !== "tabs" &&
    shell.chromeState.sidebarMode !== "history"
  );
}

function shouldUseNativeOverlays(shell: ShellState): boolean {
  return (
    !shell.window.isDestroyed() &&
    !shell.activePageIsLocalNewTab &&
    !isFullPanelMode(shell)
  );
}

function currentContentSize(shell: ShellState): {
  width: number;
  height: number;
} {
  if (shell.window.isDestroyed()) return { width: 0, height: 0 };
  const [width = 0, height = 0] = shell.window.getContentSize();
  return { width: Math.max(0, width), height: Math.max(0, height) };
}

function setViewBoundsIfChanged(
  view: WebContentsView,
  bounds: ReturnType<WebContentsView["getBounds"]>,
): void {
  const current = view.getBounds();
  if (
    current.x === bounds.x &&
    current.y === bounds.y &&
    current.width === bounds.width &&
    current.height === bounds.height
  )
    return;
  view.setBounds(bounds);
}

function applyShellLayout(shell: ShellState): void {
  if (shell.window.isDestroyed() || shells.get(shell.window) !== shell) return;
  const { views: shellViews, toolbarMetrics } = shell;
  const { width, height } = currentContentSize(shell);
  const overlayMode = shouldUseNativeOverlays(shell);
  const sidebarVisible = isSidebarVisible(shell);
  const toolbarHeight = Math.min(toolbarMetrics.toolbarHeight, height);
  const toolbarExtent = Math.min(
    Math.max(toolbarMetrics.toolbarExtent, toolbarHeight),
    height,
  );
  const fullscreen = shell.window.isFullScreen();
  const nativeFullscreen = shell.nativeFullscreen;
  const pageFullscreen = shell.pageFullscreen || shell.htmlFullscreen;

  // Keep the full React renderer alive and correctly sized for New Tab and local panels.
  // When native overlays are active it is hidden, so its full-window bounds cannot steal page input.
  setViewBoundsIfChanged(shellViews.content, { x: 0, y: 0, width, height });
  shellViews.content.setVisible(!overlayMode);

  // A wake snapshot (wake-snapshot.ts) is drawn by the toolbar surface over the page area, so the
  // toolbar view covers the whole window while one shows. Leaving overlay mode ends it.
  if (!overlayMode && pageCovers.has(shell.window)) {
    pageCovers.delete(shell.window);
    pageCoverLostListener?.(shell.window);
  }
  const coversPage = overlayMode && pageCovers.has(shell.window);
  setViewBoundsIfChanged(shellViews.toolbar, {
    x: 0,
    y: 0,
    width,
    height: coversPage ? height : toolbarExtent,
  });
  // Native and page/video fullscreen are content-only. Hide the separate toolbar overlay too, so
  // it cannot intercept clicks on the page's player controls while its renderer chrome is hidden.
  // An in-page expanded video (pageFullscreen without window fullscreen) keeps the toolbar: the page
  // still sits below it, so hiding it would only leave an empty strip.
  shellViews.toolbar.setVisible(overlayMode && !fullscreen);

  // The browser frame (Zephium's layout, crates/zephium-core/src/layout.rs): the toolbar strip runs
  // the full window width and holds the traffic lights; the sidebar, as its rail or its panel,
  // lives only below the toolbar's bottom line; live pages are a rounded card inset from both by
  // PAGE_FRAME_GAP. One ground: the window root carries the frame's ground (browserFrameGroundArgb)
  // and the toolbar strip, rail and docked panel draw none of their own over it, so they are one
  // continuous surface with no seam in any state; the card's cut-out corners show it too. On macOS
  // the ground is a translucent tint over the window's 'sidebar' vibrancy (glass, like Zephium);
  // with Reduce Transparency, in fullscreen and on other platforms it is the opaque surface. The
  // hover panel is not part of this surface: it floats over the page as its own rounded card
  // (SIDEBAR_FLOAT), so it never shares an edge with the toolbar. Off while the content renderer
  // draws everything in-page (New Tab, full panels) and in native fullscreen (no frame).
  const frameShown = overlayMode && !fullscreen;
  // Frame transparency 0 is fully solid: the opaque frame and hover card, like Linux.
  const glass =
    browserFrameIsGlass({
      platform: process.platform,
      reducedTransparency: prefersReducedTransparency(),
      fullscreen,
    }) && frameTransparencyAllowsGlass(frameTransparency);
  const ground = frameShown
    ? browserFrameGroundArgb({
        isPrivate: shell.framePrivate,
        glass,
        dark: systemUsesDarkColors(),
        transparency: frameTransparency,
      })
    : "#00000000";
  if (shell.frameGround !== ground) {
    shell.frameGround = ground;
    shell.window.contentView.setBackgroundColor(ground);
  }
  const frameTop = fullscreen ? 0 : toolbarHeight;
  const { sidebarMode, sidebarPinned } = shell.chromeState;
  const docked =
    frameShown &&
    sidebarPinned &&
    (sidebarMode === "tabs" || sidebarMode === "history");
  // The tab list's hover panel either pushes the page card aside (and is the frame's own material,
  // like the docked panel) or floats over it as its own card (Settings → Sidebar pushes page off).
  const pushing =
    frameShown &&
    !docked &&
    sidebarMode === "tabs" &&
    sidebarPushesPageForMode(sidebarPageMode);
  const floating = frameShown && !docked && sidebarMode === "tabs" && !pushing;
  if (
    shell.sidebarDocked !== docked ||
    shell.frameGlass !== glass ||
    shell.sidebarFloating !== floating ||
    shell.sidebarPushing !== pushing
  ) {
    shell.sidebarDocked = docked;
    shell.frameGlass = glass;
    shell.sidebarFloating = floating;
    shell.sidebarPushing = pushing;
    try {
      sidebarDockListener?.(shell.window, docked);
    } catch (error) {
      console.warn("Sidebar dock listener failed:", error);
    }
  }

  // The sidebar content view starts at the toolbar's bottom line; docked chrome is transparent
  // over the root frame material. A background-only sibling follows this view for temporary hover
  // blur, without adding a compositor layer to the renderer. Page-card insets stay on page views.
  // The view keeps its card width while closed (slid out and hidden, see sidebar-motion.ts), so a
  // reveal never resizes the sidebar renderer. Never wider than the card may get. During a width
  // drag the background-only sibling follows its live bounds; pointer capture stays on the sidebar.
  // A floating hover card keeps the sidebar width: the view is one float gap wider and the card
  // stands that gap in from its left edge (the renderer insets it, main insets its glass layer).
  const sidebarWidth = overlaySidebarWidth(shell, width);
  const railWidth = sidebarRailWidthForState(width, {
    nativeFullscreen: fullscreen,
    pageFullscreen,
  });
  const sidebarTop = Math.min(height, frameTop);
  shell.sidebarMotion.layout({
    y: sidebarTop,
    width: sidebarWidth + (floating ? SIDEBAR_FLOAT.gap : 0),
    height: Math.max(0, height - sidebarTop),
    railWidth,
  });
  // Open/close grows along one timeline while live pages stay on screen; entering or leaving
  // New Tab / a full panel snaps (the in-page sidebar takes over there). With the tab list the
  // collapsed view stays as the icon rail, so the sidebar never vanishes completely.
  // A fullscreen/expanded video takes the whole window: close the sidebar without an animation
  // and remove its native overlay so it cannot cover or intercept the page's player controls.
  const overlayShown =
    overlayMode && sidebarVisible && !pageFullscreen && !nativeFullscreen;
  const railShown =
    overlayMode &&
    shell.chromeState.sidebarMode === "tabs" &&
    railWidth > 0 &&
    !nativeFullscreen;
  const animate = shell.lastOverlayMode === overlayMode;
  shell.lastOverlayMode = overlayMode;
  // Live pages start right of the frame's left side: the rail while the sidebar auto-hides (Gmail's
  // left nav was cut off under it), the panel itself while it is docked. A hover/focus reveal
  // never changes the frame's rect: it floats over the card, or pushes the card's left edge aside.
  const frameLeft = pageFrameLeft({
    overlayMode,
    fullscreen,
    sidebarMode,
    sidebarPinned,
    sidebarWidth,
    railWidth,
  });
  shell.frameLeft = frameLeft;
  if (overlayShown && !shell.sidebarOverlayShown) {
    shell.sidebarOverlayShown = true;
    emitSidebarOverlay(shell, "shown");
  }
  shell.sidebarMotion.setOpen(overlayShown, {
    animate: animate && !nativeFullscreen && !pageFullscreen,
    rail: railShown,
  });
  syncPageSlide(shell);
  const frameRight = getShelfFrameRight(shell.window);
  // Fullscreen is content-only: the page fills the window from its top edge. The content renderer
  // that measures the page area is hidden over live pages, so it never reports the toolbar going away.
  shell.syncPageBounds?.(
    width,
    height,
    overlayMode,
    shell.window,
    frameLeft,
    fullscreen,
    frameRight,
  );
  syncShelfLayout(shell.window, {
    width,
    height,
    toolbarHeight,
    fullscreen,
    pageFullscreen,
  });
  const cause = shell.layoutCause ?? "layout";
  shell.layoutCause = null;
  shell.revealGuard?.noteChromeChanged(cause);
}

/** The overlay sidebar view's width: the sidebar width, never wider than the card may get. */
function overlaySidebarWidth(
  shell: ShellState,
  windowWidth = currentContentSize(shell).width,
): number {
  return Math.min(
    shell.chromeState.sidebarWidth,
    sidebarCardMaxWidth(windowWidth),
  );
}

const WINDOW_LAYOUT_EVENTS = [
  "resize",
  "maximize",
  "unmaximize",
  "restore",
  "enter-full-screen",
  "leave-full-screen",
] as const;

export function attachBrowserShell(
  window: BaseWindow,
  views: BrowserShellViews,
  expectedRendererUrls: Record<"content" | "toolbar" | "sidebar", string>,
  syncPageBounds?: BrowserShellLayoutSync,
): void {
  detachBrowserShell(window);
  setShelfLayoutInvalidator((win) => {
    const target = shells.get(win);
    if (target) scheduleShellLayout(target);
  });
  setShelfToolbarViewResolver((win) => shells.get(win)?.views.toolbar ?? null);
  const shell: ShellState = {
    window,
    views,
    renderers: new Map([
      [views.content.webContents, expectedRendererUrls.content],
      [views.toolbar.webContents, expectedRendererUrls.toolbar],
      [views.sidebar.webContents, expectedRendererUrls.sidebar],
    ]),
    chromeState: { ...DEFAULT_CHROME_STATE },
    toolbarMetrics: {
      toolbarHeight: process.platform === "darwin" ? 50 : 45,
      toolbarExtent: process.platform === "darwin" ? 50 : 45,
    },
    activePageIsLocalNewTab: true,
    revealTimer: null,
    pageExitTimer: null,
    syncPageBounds: syncPageBounds ?? null,
    layoutScheduled: false,
    scheduleLayout: () => scheduleShellLayout(shell),
    sidebarMotion: null as unknown as SidebarOverlayMotion,
    lastOverlayMode: null,
    sidebarOverlayShown: false,
    frameGround: null,
    framePrivate: false,
    frameGlass: false,
    sidebarFloating: false,
    sidebarPushing: false,
    frameLeft: null,
    pageSlide: 0,
    pageSlideHold: null,
    sidebarDocked: null,
    nativeFullscreen: false,
    htmlFullscreen: false,
    lastActiveTabId: null,
    activeTabSince: 0,
    revealGuard: null,
    layoutCause: null,
    pageFullscreen: false,
    pageFullScreenTracker: null as unknown as PageFullScreenTracker,
    dismissOnBlur: () => dismissPopoversOnWindowBlur(shell),
    dismissOnSidebarPress: (_event, mouseEvent) =>
      dismissToolbarPopoversOnPress(shell, "sidebar", mouseEvent.type),
  };
  shell.sidebarMotion = new SidebarOverlayMotion(views.sidebar, {
    onProgress: (progress, frame) => {
      // Prepare native background and page bounds before exposing the next sidebar frame.
      sidebarMotionListener?.(window, progress, frame);
      syncPageSlide(shell);
    },
    onHidden: () => {
      if (!shell.sidebarOverlayShown) return;
      shell.sidebarOverlayShown = false;
      emitSidebarOverlay(shell, "hidden");
      shell.revealGuard?.noteChromeChanged("overlay hidden");
    },
  });
  shells.set(window, shell);
  // Watch the active page for an expanded video (fullscreen API or a video covering the
  // viewport). When it expands, the sidebar collapses its rail and goes click-through so the
  // video is fully interactive; when it shrinks back, the rail returns. Only polls while the
  // sidebar rail is a floating overlay (live pages).
  shell.pageFullScreenTracker = trackPageFullScreen(
    views.content.webContents,
    (expanded) => {
      if (shell.pageFullscreen === expanded) return;
      shell.pageFullscreen = expanded;
      shell.scheduleLayout();
    },
    () => shouldUseNativeOverlays(shell),
  );
  watchFrameTheme();
  for (const contents of shell.renderers.keys())
    bindContentsToWindow(contents, window);
  for (const event of WINDOW_LAYOUT_EVENTS)
    window.on(event as "resize", shell.scheduleLayout);
  window.on("blur", shell.dismissOnBlur);
  // Main-process only: sends nothing unless a popover is open (shared/popover-dismiss.ts).
  views.sidebar.webContents.on(
    "before-mouse-event",
    shell.dismissOnSidebarPress,
  );
  window.on("closed", () => detachBrowserShell(window));
  applyShellLayout(shell);
  shell.revealGuard = new SidebarRevealGuard({
    window,
    sidebarContents: views.sidebar.webContents,
    getChrome: () => shell.chromeState,
    patchChrome: (patch, cause) => setBrowserChromeState(patch, window, cause),
    overlayShown: () =>
      shell.sidebarOverlayShown && shouldUseNativeOverlays(shell),
    sidebarBounds: () => shell.views.sidebar.getBounds(),
  });
}

// Surfaces of closed windows: their last in-flight IPC calls are dropped quietly (see ipc-retired.ts).
const retiredRenderers = new WeakSet<WebContents>();

/** A shell surface whose window has closed (it is being torn down). */
export function isRetiredShellRenderer(contents: WebContents): boolean {
  return retiredRenderers.has(contents);
}

export function detachBrowserShell(window?: BaseWindow): void {
  const targets = window
    ? [shells.get(window)].filter((shell): shell is ShellState =>
        Boolean(shell),
      )
    : [...shells.values()];
  for (const shell of targets) {
    if (!shell.window.isDestroyed()) {
      for (const event of WINDOW_LAYOUT_EVENTS)
        shell.window.removeListener(event as "resize", shell.scheduleLayout);
      shell.window.removeListener("blur", shell.dismissOnBlur);
    }
    const sidebarContents = shell.views.sidebar.webContents;
    if (!sidebarContents.isDestroyed())
      sidebarContents.removeListener(
        "before-mouse-event",
        shell.dismissOnSidebarPress,
      );
    clearPointerTimers(shell);
    shell.revealGuard?.dispose();
    shell.revealGuard = null;
    shell.sidebarMotion.dispose();
    shell.syncPageBounds = null;
    shell.pageFullScreenTracker.stop();
    for (const contents of shell.renderers.keys())
      retiredRenderers.add(contents);
    shell.renderers.clear();
    shells.delete(shell.window);
  }
}

/** Every app renderer surface in every window. */
export function getMainWindowRenderers(): WebContents[] {
  return [...shells.values()]
    .flatMap((shell) => [...shell.renderers.keys()])
    .filter((contents) => !contents.isDestroyed());
}

/** The app renderer surfaces of one window. */
export function getWindowRenderers(window: BaseWindow): WebContents[] {
  const shell = shells.get(window);
  return shell
    ? [...shell.renderers.keys()].filter((contents) => !contents.isDestroyed())
    : [];
}

/** The browser window whose shell surface `contents` is, if any. */
export function getShellWindowFor(contents: WebContents): BaseWindow | null {
  return shellForContents(contents)?.window ?? null;
}

export function isMainWindowRenderer(
  contents: WebContents,
  senderFrame: WebFrameMain | null,
): boolean {
  const expectedDocumentUrl =
    shellForContents(contents)?.renderers.get(contents);
  if (!expectedDocumentUrl || contents.isDestroyed()) return false;
  return isAuthorizedShellIpcSender({
    registered: true,
    senderIsMainFrame: senderFrame === contents.mainFrame,
    currentDocumentUrl: contents.getURL(),
    expectedDocumentUrl,
  });
}

export function isToolbarRenderer(contents: WebContents): boolean {
  if (contents.isDestroyed()) return false;
  for (const shell of shells.values())
    if (shell.views.toolbar.webContents === contents) return true;
  return false;
}

/** Broadcast to every window's app surfaces (history, bookmarks, settings and other app-wide changes). */
export function sendToMainWindowRenderers(
  channel: string,
  ...args: unknown[]
): void {
  for (const contents of getMainWindowRenderers())
    sendIfAlive(contents, channel, args);
}

/**
 * A surface whose renderer just died (it reloads itself, see crash-guard.ts) has no frame to send
 * to; skip it instead of Electron logging "Render frame was disposed" for every broadcast meanwhile.
 * It asks for fresh state when it loads again.
 */
function sendIfAlive(
  contents: WebContents,
  channel: string,
  args: unknown[],
): void {
  if (contents.isCrashed()) return;
  contents.send(channel, ...args);
}

/** Send to one window's app surfaces (its tabs, page state, find bar, chrome state). */
export function sendToWindowRenderers(
  window: BaseWindow,
  channel: string,
  ...args: unknown[]
): void {
  for (const contents of getWindowRenderers(window))
    sendIfAlive(contents, channel, args);
}

export function getBrowserChromeState(
  window?: BaseWindow | null,
): BrowserChromeState {
  const shell = shellFor(window);
  return { ...(shell?.chromeState ?? DEFAULT_CHROME_STATE) };
}

/**
 * Settings pages live in the window's Settings tab (shared/settings-tab.ts), not in the sidebar
 * mode: a request for one (old callers, the palette, a renderer) is handed to browser.ts, which
 * focuses or opens that tab. The sidebar mode then stays whatever it was (tabs).
 */
const SETTINGS_TAB_MODES: ReadonlySet<BrowserSidebarMode> = new Set([
  "settings",
  "connection",
  "newtab",
  "integrations",
  "network",
  "site",
  "privacy",
  "diagnostics",
  "watchers",
  "feeds",
  "readaloud",
]);
let settingsSectionOpener:
  ((section: BrowserSidebarMode, window: BaseWindow) => void) | null = null;

export function setSettingsSectionOpener(
  open: (section: BrowserSidebarMode, window: BaseWindow) => void,
): void {
  settingsSectionOpener = open;
}

export function isSettingsTabMode(mode: unknown): boolean {
  return (
    typeof mode === "string" &&
    SETTINGS_TAB_MODES.has(mode as BrowserSidebarMode)
  );
}

export function setBrowserChromeState(
  input: unknown,
  window?: BaseWindow | null,
  cause?: string,
): BrowserChromeState {
  const shell = shellFor(window);
  if (!shell) return getBrowserChromeState(window);
  if (typeof input !== "object" || input === null)
    return getBrowserChromeState(shell.window);
  const patch = input as Record<string, unknown>;
  const next = { ...shell.chromeState };
  const settingsSection =
    isSettingsTabMode(patch.sidebarMode) && settingsSectionOpener
      ? (patch.sidebarMode as BrowserSidebarMode)
      : null;
  if (
    !settingsSection &&
    typeof patch.sidebarMode === "string" &&
    SIDEBAR_MODES.has(patch.sidebarMode as BrowserSidebarMode)
  ) {
    next.sidebarMode = patch.sidebarMode as BrowserSidebarMode;
  }
  if (typeof patch.sidebarPinned === "boolean")
    next.sidebarPinned = patch.sidebarPinned;
  if (typeof patch.sidebarHovered === "boolean")
    next.sidebarHovered = patch.sidebarHovered;
  if (typeof patch.sidebarFocused === "boolean")
    next.sidebarFocused = patch.sidebarFocused;
  if (
    typeof patch.sidebarWidth === "number" &&
    Number.isFinite(patch.sidebarWidth)
  )
    next.sidebarWidth = normalizeSidebarWidth(patch.sidebarWidth);
  if (typeof patch.sidebarResizing === "boolean")
    next.sidebarResizing = patch.sidebarResizing;
  shell.chromeState = next;
  shell.layoutCause =
    cause ??
    `set ${Object.keys(patch)
      .filter((key) => key.startsWith("sidebar"))
      .map((key) => `${key}=${String(patch[key])}`)
      .join(" ")}`;
  if (
    next.sidebarPinned ||
    next.sidebarHovered ||
    next.sidebarFocused ||
    next.sidebarResizing ||
    next.sidebarMode !== "tabs"
  )
    clearPointerTimers(shell);
  applyShellLayout(shell);
  // Always sent, also when only a settings page was asked for: a renderer that set the mode itself
  // (optimistically) gets the real one back.
  sendToWindowRenderers(
    shell.window,
    "browser:chrome-state",
    getBrowserChromeState(shell.window),
  );
  if (settingsSection) settingsSectionOpener?.(settingsSection, shell.window);
  return getBrowserChromeState(shell.window);
}

/**
 * Main published the window's active tab: when it differs from the last one seen, close the History
 * panel here, in order with the shortcut that toggles it, rather than in the toolbar when the
 * (per-frame coalesced) tab broadcast lands. That broadcast can arrive after a History panel opened
 * just after the switch (switch tab, Cmd+Y right away) and closed it again. A transient "no active
 * tab" (mid-close) is skipped, so closing the active tab still counts as a switch.
 */
export function noteActiveTabForHistoryPanel(
  activeTabId: string | null | undefined,
  window?: BaseWindow | null,
): void {
  const shell = shellFor(window);
  if (!shell || !activeTabId) return;
  const previous = shell.lastActiveTabId;
  shell.lastActiveTabId = activeTabId;
  if (previous !== activeTabId) shell.activeTabSince = Date.now();
  const mode = shell.chromeState.sidebarMode;
  const next = sidebarModeAfterTabSwitch(mode, previous, activeTabId);
  if (next !== mode) setBrowserChromeState({ sidebarMode: next }, shell.window);
}

/**
 * When the window's active tab became active (epoch ms; 0 before the first one), stamped in order
 * with whatever main sends next (a Reading List / bookmark popover it opens right after a switch).
 */
export function activeTabSinceFor(window?: BaseWindow | null): number {
  return shellFor(window)?.activeTabSince ?? 0;
}

/** Track mouse input delivered to the full-width live page without placing a hit-test view above it. */
export function handleBrowserPageMouseEvent(
  input: { type: string; x: number; windowX?: number; windowY?: number },
  window?: BaseWindow | null,
): void {
  const shell = shellFor(window);
  if (!shell) return;
  dismissToolbarPopoversOnPress(shell, "page", input.type);
  // A press on the page lets go of hover/focus/drag holds; any move or release reaching the page
  // ends a sidebar drag whose mouseup the sidebar never saw.
  shell.revealGuard?.handlePageMouse(input);
  handleShelfPageMouse(shell.window, {
    type: input.type,
    windowX: input.windowX ?? input.x,
    windowY: input.windowY ?? 0,
  });
  const { chromeState } = shell;
  if (!shouldUseNativeOverlays(shell) || chromeState.sidebarMode !== "tabs") {
    clearPointerTimers(shell);
    return;
  }

  if (input.type === "mouseDown") {
    clearRevealTimer(shell);
    return;
  }
  if (input.type !== "mouseMove") return;

  if (!isSidebarVisible(shell)) {
    clearPageExitTimer(shell);
    if (input.x <= REVEAL_WIDTH) {
      if (!shell.revealTimer) {
        // The reveal waits REVEAL_DELAY_MS; start the backdrop capture now so it's ready when it shows.
        emitSidebarOverlay(shell, "prefetch");
        shell.revealTimer = setTimeout(() => {
          shell.revealTimer = null;
          if (
            shouldUseNativeOverlays(shell) &&
            shell.chromeState.sidebarMode === "tabs" &&
            !isSidebarVisible(shell)
          ) {
            setBrowserChromeState(
              { sidebarHovered: true },
              shell.window,
              "page edge hover reveal",
            );
          }
        }, REVEAL_DELAY_MS);
      }
    } else {
      clearRevealTimer(shell);
    }
    return;
  }

  clearRevealTimer(shell);
  if (
    !chromeState.sidebarPinned &&
    !chromeState.sidebarFocused &&
    input.x >=
      Math.min(chromeState.sidebarWidth, currentContentSize(shell).width)
  ) {
    if (!shell.pageExitTimer) {
      shell.pageExitTimer = setTimeout(() => {
        shell.pageExitTimer = null;
        const state = shell.chromeState;
        if (
          shouldUseNativeOverlays(shell) &&
          state.sidebarMode === "tabs" &&
          state.sidebarHovered &&
          !state.sidebarPinned &&
          !state.sidebarFocused
        ) {
          setBrowserChromeState(
            { sidebarHovered: false },
            shell.window,
            "pointer moved onto the page",
          );
        }
      }, PAGE_EXIT_DELAY_MS);
    }
  } else {
    clearPageExitTimer(shell);
  }
}

function popoverState(shell: ShellState): ToolbarPopoverState {
  const { toolbarHeight, toolbarExtent, popoverOpen } = shell.toolbarMetrics;
  return {
    overlayMode: shouldUseNativeOverlays(shell),
    toolbarHeight,
    toolbarExtent,
    popoverOpen,
    historyOpen: shell.chromeState.sidebarMode === "history",
  };
}

function sendPopoverDismiss(
  reason: PopoverDismissReason,
  targets: WebContents[],
): void {
  for (const contents of targets)
    if (!contents.isDestroyed()) contents.send(POPOVER_DISMISS_CHANNEL, reason);
}

/**
 * A press on the page or the sidebar view closes the toolbar's popovers: the toolbar's document
 * never sees those clicks (separate WebContentsViews), and the toolbar may not even have had focus
 * to lose.
 */
function dismissToolbarPopoversOnPress(
  shell: ShellState,
  surface: "page" | "sidebar",
  mouseType: string,
): void {
  const reason = surfacePressDismissReason(
    surface,
    mouseType,
    popoverState(shell),
  );
  if (reason) sendPopoverDismiss(reason, [shell.views.toolbar.webContents]);
}

/** The window losing focus closes popovers in whichever surface draws the toolbar. */
function dismissPopoversOnWindowBlur(shell: ShellState): void {
  const state = popoverState(shell);
  // Off overlay mode the content renderer draws the toolbar; its own document blur may not fire if
  // focus was on the page, so tell it too.
  if (!state.overlayMode)
    return sendPopoverDismiss("window-blur", [shell.views.content.webContents]);
  if (windowBlurDismissesPopovers(state))
    sendPopoverDismiss("window-blur", [shell.views.toolbar.webContents]);
}

export function setBrowserChromeMetrics(
  input: unknown,
  window?: BaseWindow | null,
): BrowserChromeMetrics {
  const shell = shellFor(window);
  if (!shell) return { toolbarHeight: 45, toolbarExtent: 45 };
  const { toolbarMetrics } = shell;
  if (typeof input === "object" && input !== null) {
    const candidate = input as Record<string, unknown>;
    if (
      typeof candidate.toolbarHeight === "number" &&
      Number.isFinite(candidate.toolbarHeight)
    ) {
      toolbarMetrics.toolbarHeight = Math.max(
        32,
        Math.min(180, Math.round(candidate.toolbarHeight)),
      );
    }
    if (
      typeof candidate.toolbarExtent === "number" &&
      Number.isFinite(candidate.toolbarExtent)
    ) {
      // Rounded up: a fractional popover bottom rounded down clipped its last pixel row.
      toolbarMetrics.toolbarExtent = Math.max(
        toolbarMetrics.toolbarHeight,
        Math.min(2400, Math.ceil(candidate.toolbarExtent)),
      );
    }
    if (typeof candidate.popoverOpen === "boolean")
      toolbarMetrics.popoverOpen = candidate.popoverOpen;
  }
  applyShellLayout(shell);
  return { ...toolbarMetrics, windowHeight: currentContentSize(shell).height };
}

export function setBrowserPageIsLocalNewTab(
  isLocalNewTab: boolean,
  window?: BaseWindow | null,
): void {
  const shell = shellFor(window);
  if (!shell || shell.activePageIsLocalNewTab === isLocalNewTab) return;
  shell.activePageIsLocalNewTab = isLocalNewTab;
  if (isLocalNewTab) clearPointerTimers(shell);
  applyShellLayout(shell);
}

export function getMainRendererOrigin(
  contents: WebContents,
): { x: number; y: number } | null {
  const shell = shellForContents(contents);
  if (!shell) return null;
  if (contents === shell.views.sidebar.webContents)
    return { x: 0, y: shell.toolbarMetrics.toolbarHeight };
  if (
    contents === shell.views.content.webContents ||
    contents === shell.views.toolbar.webContents
  )
    return { x: 0, y: 0 };
  return null;
}

/**
 * Snapshot of the local New Tab page (drawn by the full content renderer, not a site view),
 * cropped to the page area. Null when it isn't on screen.
 */
export async function captureLocalNewTabPage(
  rect: { x: number; y: number; width: number; height: number },
  window?: BaseWindow | null,
): Promise<Electron.NativeImage | null> {
  const shell = shellFor(window);
  if (
    !shell ||
    !shell.activePageIsLocalNewTab ||
    rect.width <= 0 ||
    rect.height <= 0
  )
    return null;
  const contents = shell.views.content.webContents;
  if (contents.isDestroyed() || !shell.views.content.getVisible()) return null;
  return capturePageWithin(contents, rect);
}

/** Focus whichever shell surface is showing the page area (the New Tab page lives in the content renderer). */
export function focusVisibleShellPage(window?: BaseWindow | null): boolean {
  const shell = shellFor(window);
  if (!shell || shouldUseNativeOverlays(shell)) return false;
  const contents = shell.views.content.webContents;
  if (contents.isDestroyed()) return false;
  contents.focus();
  return true;
}

/** F6 everywhere, plus Alt+D on Windows/Linux (Chrome's bindings). Cmd/Ctrl+L goes through the tab shortcuts. */
export function isFocusAddressShortcut(
  input: Pick<
    Electron.Input,
    "type" | "key" | "code" | "alt" | "control" | "meta" | "shift"
  >,
): boolean {
  if (input.type !== "keyDown") return false;
  if (
    input.key === "F6" &&
    !input.alt &&
    !input.control &&
    !input.meta &&
    !input.shift
  )
    return true;
  return (
    process.platform !== "darwin" &&
    input.alt &&
    !input.control &&
    !input.meta &&
    !input.shift &&
    input.code === "KeyD"
  );
}

/** True while live pages show with the toolbar/sidebar overlay surfaces above them (not New Tab or a full panel). */
export function isNativeOverlayMode(window?: BaseWindow | null): boolean {
  const shell = shellFor(window);
  return Boolean(shell && shouldUseNativeOverlays(shell));
}

/** Focus the toolbar overlay and send it a message; false when the toolbar surface isn't on screen. */
export function sendToToolbarRenderer(
  channel: string,
  focus: boolean,
  ...args: unknown[]
): boolean {
  const shell = shellFor();
  if (!shell || !shouldUseNativeOverlays(shell)) return false;
  const target = shell.views.toolbar.webContents;
  if (target.isDestroyed()) return false;
  if (focus) target.focus();
  target.send(channel, ...args);
  return true;
}

/**
 * Stack a small native view directly above the site pages but below every shell surface,
 * so the sidebar, toolbar popups and tab overview still cover it.
 */
export function addViewAbovePages(
  view: WebContentsView,
  window?: BaseWindow | null,
): boolean {
  const shell = shellFor(window);
  if (!shell || shell.window.isDestroyed()) return false;
  const index = shell.window.contentView.children.indexOf(shell.views.content);
  shell.window.contentView.addChildView(view, index < 0 ? undefined : index);
  return true;
}

function visibleShellTarget(shell: ShellState): WebContents | null {
  const target = shouldUseNativeOverlays(shell)
    ? shell.views.toolbar.webContents
    : shell.views.content.webContents;
  return target.isDestroyed() ? null : target;
}

/** Send to whichever surface is drawing the toolbar right now (overlay toolbar or the content surface). */
export function sendToVisibleToolbarSurface(
  channel: string,
  ...args: unknown[]
): boolean {
  const shell = shellFor();
  const target = shell ? visibleShellTarget(shell) : null;
  if (!shell || !target) return false;
  if (!shell.window.isDestroyed() && !shell.window.isFocused())
    shell.window.focus();
  target.focus();
  target.send(channel, ...args);
  return true;
}

export function sendFocusAddressToVisibleRenderer(
  window?: BaseWindow | null,
): void {
  const shell = shellFor(window);
  const target = shell ? visibleShellTarget(shell) : null;
  if (!shell || !target) return;
  // Bring the window forward first so focus lands even when an extension popup or devtools had it.
  if (!shell.window.isDestroyed() && !shell.window.isFocused())
    shell.window.focus();
  target.focus();
  target.send("browser:focus-address");
}

/** Focus the shell surface over the page area (toolbar overlay on live pages, else the content renderer) and message it. */
export function sendToVisibleShellRenderer(
  channel: string,
  ...args: unknown[]
): boolean {
  const shell = shellFor();
  const target = shell ? visibleShellTarget(shell) : null;
  if (!shell || !target) return false;
  if (!shell.window.isDestroyed() && !shell.window.isFocused())
    shell.window.focus();
  target.focus();
  target.send(channel, ...args);
  return true;
}

/** The overlay sidebar content view of a window (its native backdrop, when needed, is a sibling). */
export function getSidebarOverlayView(
  window: BaseWindow,
): WebContentsView | null {
  const shell = shells.get(window);
  return shell && !shell.window.isDestroyed() ? shell.views.sidebar : null;
}

/** True while the overlay sidebar is on screen above a live page in this window. */
export function isSidebarOverlayShown(window: BaseWindow): boolean {
  return Boolean(shells.get(window)?.sidebarOverlayShown);
}

/** Every browser window with a shell. */
export function getShellWindows(): BaseWindow[] {
  return [...shells.keys()].filter((window) => !window.isDestroyed());
}
