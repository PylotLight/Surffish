import * as electron from "electron";
import type {
  BaseWindow,
  IpcMainEvent,
  Session,
  View,
  WebContents,
  WebContentsView,
} from "electron";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  clampShelfWidth,
  DEFAULT_SHELF_MODE,
  isPointerInRightRevealZone,
  isPointerOutsideShelfCard,
  isShelfVisible,
  SHELF_DEFAULT_WIDTH,
  SHELF_EXIT_DELAY_MS,
  SHELF_REVEAL_DELAY_MS,
  SHELF_REVEAL_WIDTH,
  shelfFrameRight,
  shelfLayoutRects,
  type ShelfLayoutRects,
  type ShelfMode,
  type ShelfPanelSpec,
  type ShelfState,
} from "../shared/shelf";
import { sidebarFloatShadowRects } from "../shared/sidebar-card";
import { scaleArgbAlpha } from "../shared/sidebar-motion";
import { buildShelfChromeHtml } from "./shelf-page";

export interface ShelfWindowMetrics {
  width: number;
  height: number;
  toolbarHeight: number;
  fullscreen: boolean;
  pageFullscreen: boolean;
}

export interface ShelfExtensionHostSupport {
  getSession: () => Session;
  getExtensionPreloadPath: () => string;
  isAllowedExtensionUrl: (url: string, extensionId: string) => boolean;
  onOpenExtensionPage: (url: string, extensionUrl: string) => void;
  onOpenExternalHttpUrl: (url: string) => void;
}

interface ShelfHost {
  window: BaseWindow;
  chromeView: WebContentsView | null;
  panelView: WebContentsView | null;
  shadowViews: View[];
  shadowKey: string;
  panel: ShelfPanelSpec | null;
  open: boolean;
  mode: ShelfMode;
  pinned: boolean;
  hovered: boolean;
  focused: boolean;
  width: number;
  metrics: ShelfWindowMetrics;
  lastRects: ShelfLayoutRects | null;
  revealTimer: ReturnType<typeof setTimeout> | null;
  exitTimer: ReturnType<typeof setTimeout> | null;
  resizing: { startScreenX: number; startWidth: number } | null;
  chromeReady: boolean;
}

const hosts = new Map<BaseWindow, ShelfHost>();

let layoutInvalidator: ((window: BaseWindow) => void) | null = null;
let toolbarViewResolver:
  ((window: BaseWindow) => WebContentsView | null) | null = null;
let extensionHostSupport: ShelfExtensionHostSupport | null = null;
let ipcRegistered = false;

let preferredMode: ShelfMode = DEFAULT_SHELF_MODE;
let preferredWidth = SHELF_DEFAULT_WIDTH;
let preferredPinned = true;

const MAIN_DIR = dirname(fileURLToPath(import.meta.url));

function shelfPreloadPath(): string {
  return join(MAIN_DIR, "../preload/shelf.cjs");
}

function alphaBlack(alpha: number): string {
  const byte = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `#${byte}000000`;
}

function live(
  contents: WebContents | null | undefined,
): contents is WebContents {
  return Boolean(contents && !contents.isDestroyed());
}

function hostForChrome(event: IpcMainEvent): ShelfHost | null {
  for (const host of hosts.values()) {
    if (host.chromeView && host.chromeView.webContents === event.sender)
      return host;
  }
  return null;
}

function clearTimers(host: ShelfHost): void {
  if (host.revealTimer) {
    clearTimeout(host.revealTimer);
    host.revealTimer = null;
  }
  if (host.exitTimer) {
    clearTimeout(host.exitTimer);
    host.exitTimer = null;
  }
}

function invalidateLayout(host: ShelfHost): void {
  if (host.window.isDestroyed()) return;
  if (layoutInvalidator) {
    layoutInvalidator(host.window);
  } else {
    applyShelfLayout(host);
  }
}

function publishState(host: ShelfHost): void {
  if (!host.chromeView || !live(host.chromeView.webContents)) return;
  const state: ShelfState = {
    open: host.open,
    mode: host.mode,
    pinned: host.pinned,
    hovered: host.hovered,
    focused: host.focused,
    width: host.width,
    panel: host.panel
      ? {
          id: host.panel.id,
          kind: host.panel.kind,
          title: host.panel.title,
          iconUrl: host.panel.iconUrl ?? null,
        }
      : null,
    dark: electron.nativeTheme.shouldUseDarkColors,
    glass: false,
  };
  host.chromeView.webContents.send("shelf:state", state);
}

function registerIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  const { ipcMain } = electron;
  ipcMain.on("shelf:close", (event) => {
    const host = hostForChrome(event);
    if (host) closeShelfHost(host);
  });
  ipcMain.on("shelf:toggle-mode", (event) => {
    const host = hostForChrome(event);
    if (!host) return;
    host.mode = host.mode === "docked" ? "floating" : "docked";
    preferredMode = host.mode;
    if (host.mode === "docked") {
      host.hovered = false;
      clearTimers(host);
    }
    publishState(host);
    invalidateLayout(host);
  });
  ipcMain.on("shelf:toggle-pinned", (event) => {
    const host = hostForChrome(event);
    if (!host) return;
    host.pinned = !host.pinned;
    preferredPinned = host.pinned;
    if (!host.pinned) {
      host.hovered = true;
    }
    clearTimers(host);
    publishState(host);
    invalidateLayout(host);
  });
  ipcMain.on("shelf:pointer-enter", (event) => {
    const host = hostForChrome(event);
    if (!host) return;
    clearTimers(host);
    if (
      host.mode === "floating" &&
      !host.pinned &&
      host.open &&
      !host.hovered
    ) {
      host.hovered = true;
      publishState(host);
      invalidateLayout(host);
    }
  });
  ipcMain.on("shelf:pointer-leave", (event) => {
    const host = hostForChrome(event);
    if (!host) return;
    if (
      host.mode === "floating" &&
      !host.pinned &&
      !host.focused &&
      !host.resizing &&
      host.hovered
    ) {
      scheduleExit(host);
    }
  });
  ipcMain.on("shelf:resize-start", (event, screenX: number) => {
    const host = hostForChrome(event);
    if (!host || !Number.isFinite(screenX)) return;
    clearTimers(host);
    host.resizing = { startScreenX: screenX, startWidth: host.width };
  });
  ipcMain.on("shelf:resize-move", (event, screenX: number) => {
    const host = hostForChrome(event);
    if (!host || !host.resizing || !Number.isFinite(screenX)) return;
    const delta = host.resizing.startScreenX - screenX;
    const nextWidth = clampShelfWidth(
      host.resizing.startWidth + delta,
      host.metrics.width,
    );
    if (nextWidth > 0 && nextWidth !== host.width) {
      host.width = nextWidth;
      preferredWidth = nextWidth;
      invalidateLayout(host);
    }
  });
  ipcMain.on("shelf:resize-end", (event) => {
    const host = hostForChrome(event);
    if (!host) return;
    host.resizing = null;
  });
}

function insertShelfView(window: BaseWindow, view: View): void {
  if (window.isDestroyed()) return;
  const toolbar = toolbarViewResolver?.(window) ?? null;
  const children = window.contentView.children;
  const toolbarIndex = toolbar ? children.indexOf(toolbar) : -1;
  if (toolbarIndex >= 0) {
    window.contentView.addChildView(view, toolbarIndex);
  } else {
    window.contentView.addChildView(view);
  }
}

function ensureChromeView(host: ShelfHost): WebContentsView | null {
  if (host.window.isDestroyed()) return null;
  if (host.chromeView && live(host.chromeView.webContents)) {
    return host.chromeView;
  }
  const preload = shelfPreloadPath();
  const view = new electron.WebContentsView({
    webPreferences: {
      preload: existsSync(preload) ? preload : undefined,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      transparent: true,
    },
  });
  view.setBackgroundColor("#00000000");
  view.setVisible(false);
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  insertShelfView(host.window, view);
  host.chromeView = view;
  host.chromeReady = false;

  view.webContents.on("focus", () => {
    host.focused = true;
    clearTimers(host);
    publishState(host);
  });
  view.webContents.on("blur", () => {
    host.focused = false;
    if (host.mode === "floating" && !host.pinned && host.hovered) {
      scheduleExit(host);
    }
    publishState(host);
  });
  view.webContents.once("did-finish-load", () => {
    host.chromeReady = true;
    publishState(host);
  });

  const html = buildShelfChromeHtml();
  void view.webContents.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
  );
  return view;
}

function disposePanelView(host: ShelfHost): void {
  const view = host.panelView;
  host.panelView = null;
  if (!view) return;
  try {
    if (!host.window.isDestroyed()) {
      host.window.contentView.removeChildView(view);
    }
    if (!view.webContents.isDestroyed()) {
      view.webContents.close();
    }
  } catch {
    // Window or contents already closing.
  }
}

function createPanelView(
  host: ShelfHost,
  spec: ShelfPanelSpec,
): WebContentsView | null {
  if (host.window.isDestroyed()) return null;
  const isExtension = spec.kind === "extension";
  const support = extensionHostSupport;
  const preload =
    spec.preload === "extension-host" && support
      ? support.getExtensionPreloadPath()
      : spec.preload && spec.preload !== "none"
        ? spec.preload
        : undefined;
  const session = isExtension && support ? support.getSession() : undefined;

  const view = new electron.WebContentsView({
    webPreferences: {
      session,
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  view.setVisible(false);
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  insertShelfView(host.window, view);

  const contents = view.webContents;
  contents.on("focus", () => {
    host.focused = true;
    clearTimers(host);
    publishState(host);
  });
  contents.on("blur", () => {
    host.focused = false;
    if (host.mode === "floating" && !host.pinned && host.hovered) {
      scheduleExit(host);
    }
    publishState(host);
  });
  contents.on("will-navigate", (event, url) => {
    if (spec.allowedOrigin && !url.startsWith(spec.allowedOrigin)) {
      event.preventDefault();
      return;
    }
    if (
      isExtension &&
      spec.extensionId &&
      support &&
      !support.isAllowedExtensionUrl(url, spec.extensionId)
    ) {
      event.preventDefault();
    }
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isExtension && spec.allowedOrigin && support) {
      if (url.startsWith(spec.allowedOrigin)) {
        support.onOpenExtensionPage(url, spec.allowedOrigin);
      } else if (/^https?:\/\//i.test(url)) {
        support.onOpenExternalHttpUrl(url);
      }
    } else if (/^https?:\/\//i.test(url) && support) {
      support.onOpenExternalHttpUrl(url);
    }
    return { action: "deny" };
  });

  void contents.loadURL(spec.url).catch((error: unknown) => {
    console.warn(`Could not load shelf panel ${spec.id}:`, error);
  });
  return view;
}

function hideShadows(host: ShelfHost): void {
  if (host.shadowKey === "") return;
  host.shadowKey = "";
  for (const view of host.shadowViews) {
    try {
      view.setVisible(false);
    } catch {
      // Ignore teardown errors.
    }
  }
}

function updateShadows(host: ShelfHost, rects: ShelfLayoutRects): void {
  if (!rects.floating || rects.card.width <= 0 || rects.card.height <= 0) {
    hideShadows(host);
    return;
  }
  const shadowRects = sidebarFloatShadowRects(rects.card, rects.radius);
  const key = JSON.stringify(shadowRects);
  if (host.shadowKey === key) return;
  if (host.shadowViews.length === 0 && !host.window.isDestroyed()) {
    const chrome = host.chromeView;
    const children = host.window.contentView.children;
    const chromeIndex = chrome ? children.indexOf(chrome) : -1;
    for (let i = 0; i < shadowRects.length; i++) {
      const layer = new electron.View();
      layer.setVisible(false);
      layer.setBackgroundBlur(0);
      host.shadowViews.push(layer);
    }
    for (const layer of [...host.shadowViews].reverse()) {
      if (chromeIndex >= 0) {
        host.window.contentView.addChildView(layer, chromeIndex);
      } else {
        insertShelfView(host.window, layer);
      }
    }
  }
  host.shadowKey = key;
  shadowRects.forEach((rect, i) => {
    const layer = host.shadowViews[i];
    if (!layer) return;
    layer.setBorderRadius(rect.radius);
    layer.setBounds({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });
    layer.setBackgroundColor(scaleArgbAlpha(alphaBlack(rect.alpha), 1));
    layer.setVisible(true);
  });
}

function applyShelfLayout(host: ShelfHost): void {
  if (host.window.isDestroyed()) return;
  const visible =
    isShelfVisible(host) &&
    !host.metrics.fullscreen &&
    !host.metrics.pageFullscreen;
  const rects = shelfLayoutRects({
    windowWidth: host.metrics.width,
    windowHeight: host.metrics.height,
    toolbarHeight: host.metrics.toolbarHeight,
    width: host.width,
    mode: host.mode,
    visible,
    fullscreen: host.metrics.fullscreen || host.metrics.pageFullscreen,
  });
  host.lastRects = rects;

  if (!visible || rects.card.width <= 0 || rects.card.height <= 0) {
    hideShadows(host);
    host.chromeView?.setVisible(false);
    host.panelView?.setVisible(false);
    return;
  }

  ensureChromeView(host);
  updateShadows(host, rects);

  if (host.chromeView) {
    host.chromeView.setBorderRadius(rects.radius);
    host.chromeView.setBounds(rects.card);
    host.chromeView.setVisible(true);
  }
  if (host.panelView) {
    const inset = rects.floating ? 1 : 0;
    host.panelView.setBorderRadius(rects.floating ? 10 : 0);
    host.panelView.setBounds({
      x: rects.content.x + inset,
      y: rects.content.y,
      width: Math.max(0, rects.content.width - inset * 2),
      height: Math.max(0, rects.content.height - inset),
    });
    host.panelView.setVisible(true);
  }
}

function scheduleExit(host: ShelfHost): void {
  if (host.exitTimer) return;
  host.exitTimer = setTimeout(() => {
    host.exitTimer = null;
    if (
      host.mode === "floating" &&
      !host.pinned &&
      !host.focused &&
      !host.resizing &&
      host.hovered
    ) {
      host.hovered = false;
      publishState(host);
      invalidateLayout(host);
    }
  }, SHELF_EXIT_DELAY_MS);
}

function closeShelfHost(host: ShelfHost): void {
  clearTimers(host);
  host.open = false;
  host.hovered = false;
  host.focused = false;
  host.panel = null;
  disposePanelView(host);
  publishState(host);
  invalidateLayout(host);
}

// ---------------------------------------------------------------------------
// Public API

export function setShelfLayoutInvalidator(
  invalidator: ((window: BaseWindow) => void) | null,
): void {
  layoutInvalidator = invalidator;
}

export function setShelfToolbarViewResolver(
  resolver: ((window: BaseWindow) => WebContentsView | null) | null,
): void {
  toolbarViewResolver = resolver;
}

export function setShelfExtensionHostSupport(
  support: ShelfExtensionHostSupport | null,
): void {
  extensionHostSupport = support;
}

export function attachShelf(window: BaseWindow): void {
  registerIpc();
  if (hosts.has(window)) return;
  const [width = 0, height = 0] = window.getContentSize();
  hosts.set(window, {
    window,
    chromeView: null,
    panelView: null,
    shadowViews: [],
    shadowKey: "",
    panel: null,
    open: false,
    mode: preferredMode,
    pinned: preferredPinned,
    hovered: false,
    focused: false,
    width: preferredWidth,
    metrics: {
      width,
      height,
      toolbarHeight: 50,
      fullscreen: window.isFullScreen(),
      pageFullscreen: false,
    },
    lastRects: null,
    revealTimer: null,
    exitTimer: null,
    resizing: null,
    chromeReady: false,
  });
}

export function detachShelf(window: BaseWindow): void {
  const host = hosts.get(window);
  if (!host) return;
  hosts.delete(window);
  clearTimers(host);
  disposePanelView(host);
  for (const shadow of host.shadowViews) {
    try {
      if (!window.isDestroyed()) window.contentView.removeChildView(shadow);
    } catch {
      // Ignore teardown errors.
    }
  }
  host.shadowViews = [];
  if (host.chromeView) {
    const view = host.chromeView;
    host.chromeView = null;
    try {
      if (!window.isDestroyed()) window.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close();
    } catch {
      // Ignore teardown errors.
    }
  }
}

export function openShelfPanel(
  spec: ShelfPanelSpec,
  window: BaseWindow | null,
): boolean {
  if (!window || window.isDestroyed()) return false;
  attachShelf(window);
  const host = hosts.get(window);
  if (!host) return false;

  clearTimers(host);
  const samePanel =
    host.panel?.id === spec.id &&
    host.panel?.kind === spec.kind &&
    host.panelView &&
    live(host.panelView.webContents);

  if (samePanel && host.panelView) {
    if (host.panel?.url !== spec.url) {
      void host.panelView.webContents.loadURL(spec.url);
    }
    host.panel = { ...spec };
  } else {
    disposePanelView(host);
    host.panel = { ...spec };
    ensureChromeView(host);
    host.panelView = createPanelView(host, spec);
  }

  host.open = true;
  if (host.mode === "floating" && !host.pinned) {
    host.hovered = true;
  }
  publishState(host);
  invalidateLayout(host);
  return true;
}

export function closeShelfPanel(
  panelId?: string,
  window?: BaseWindow | null,
): void {
  const targets = window
    ? [hosts.get(window)].filter(Boolean)
    : [...hosts.values()];
  for (const host of targets) {
    if (!host) continue;
    if (!panelId || host.panel?.id === panelId) {
      closeShelfHost(host);
    }
  }
}

export function getShelfFrameRight(window: BaseWindow): number {
  const host = hosts.get(window);
  if (!host) return 0;
  const visible =
    isShelfVisible(host) &&
    !host.metrics.fullscreen &&
    !host.metrics.pageFullscreen;
  return shelfFrameRight({
    visible,
    mode: host.mode,
    width: host.width,
    windowWidth: host.metrics.width,
    fullscreen: host.metrics.fullscreen || host.metrics.pageFullscreen,
  });
}

export function syncShelfLayout(
  window: BaseWindow,
  metrics: ShelfWindowMetrics,
): void {
  const host = hosts.get(window);
  if (!host) return;
  host.metrics = metrics;
  applyShelfLayout(host);
}

export function handleShelfPageMouse(
  window: BaseWindow,
  input: { type: string; windowX: number; windowY: number },
): void {
  const host = hosts.get(window);
  if (!host || !host.panel || !host.open) return;
  if (
    host.mode !== "floating" ||
    host.pinned ||
    host.metrics.fullscreen ||
    host.metrics.pageFullscreen
  ) {
    clearTimers(host);
    return;
  }

  if (input.type === "mouseDown") {
    if (host.revealTimer) {
      clearTimeout(host.revealTimer);
      host.revealTimer = null;
    }
    if (host.hovered && !host.focused && !host.resizing) {
      host.hovered = false;
      publishState(host);
      invalidateLayout(host);
    }
    return;
  }
  if (input.type !== "mouseMove") return;

  const visible = isShelfVisible(host);
  if (!visible) {
    if (host.exitTimer) {
      clearTimeout(host.exitTimer);
      host.exitTimer = null;
    }
    if (
      isPointerInRightRevealZone({
        windowX: input.windowX,
        windowWidth: host.metrics.width,
        revealWidth: SHELF_REVEAL_WIDTH,
      })
    ) {
      if (!host.revealTimer) {
        host.revealTimer = setTimeout(() => {
          host.revealTimer = null;
          if (
            host.panel &&
            host.open &&
            host.mode === "floating" &&
            !host.pinned &&
            !host.hovered
          ) {
            host.hovered = true;
            publishState(host);
            invalidateLayout(host);
          }
        }, SHELF_REVEAL_DELAY_MS);
      }
    } else if (host.revealTimer) {
      clearTimeout(host.revealTimer);
      host.revealTimer = null;
    }
    return;
  }

  if (host.revealTimer) {
    clearTimeout(host.revealTimer);
    host.revealTimer = null;
  }
  if (
    !host.focused &&
    !host.resizing &&
    host.lastRects &&
    isPointerOutsideShelfCard({
      windowX: input.windowX,
      windowY: input.windowY,
      card: host.lastRects.card,
    })
  ) {
    scheduleExit(host);
  } else if (host.exitTimer) {
    clearTimeout(host.exitTimer);
    host.exitTimer = null;
  }
}

export function isShelfExtensionContents(
  extensionId: string,
  sender: WebContents,
): boolean {
  for (const host of hosts.values()) {
    if (
      host.panel?.kind === "extension" &&
      host.panel.extensionId === extensionId &&
      host.panelView &&
      live(host.panelView.webContents) &&
      host.panelView.webContents === sender
    ) {
      return true;
    }
  }
  return false;
}

export function disposeAllShelves(): void {
  for (const window of [...hosts.keys()]) {
    detachShelf(window);
  }
}
