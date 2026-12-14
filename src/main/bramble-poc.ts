import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  screen,
  type BaseWindow,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  BrambleExtensionState,
  BramblePopupAnchor,
} from "../shared/types";
import { getBrowserSession } from "./browser-session";
import {
  closeBrambleExtensionTabs,
  closeTabKeepingWindow,
  isBrambleExtensionTab,
  openBrambleExtensionTab,
} from "./browser";
import {
  adaptBrambleFirefoxManifest,
  BRAMBLE_BROWSER_ALIAS_FILE,
  BRAMBLE_BROWSER_ALIAS_SOURCE,
  isBrambleDetachedPopoutUrl,
  isBrambleExtensionUrl,
  addBrambleQrJoin,
  isRecord,
  stageBrambleFirefoxBuild,
} from "./bramble-poc-adapter";
import BRAMBLE_QR_JOIN_SOURCE from "../shared/bramble-qr-join-page.cjs?raw";
import BRAMBLE_SETUP_CLOSE_SOURCE from "../shared/bramble-setup-close-page.cjs?raw";
import { isBrambleSetupPageUrl } from "../shared/bramble-setup-close";
import {
  BRAMBLE_VAULT_PROBE_SCRIPT,
  classifyBrambleVaultProbe,
} from "../shared/bramble-quick-unlock";
import { registerBrambleExtensionIdProvider } from "./bramble-camera-permission";
import {
  buildBrambleMenu,
  type ExtensionToolbarMenuAction,
} from "./extension-toolbar-menu";
import {
  compareBrambleVersions,
  downloadVerifiedBrambleFirefoxRelease,
  extractBrambleFirefoxArchive,
  fetchLatestBrambleFirefoxRelease,
  sha256Hex,
} from "./bramble-release";
import { getMainWindow } from "./window";
import type { ExtensionTabsCaller } from "./extension-tabs-host";
import {
  anchoredPopupBounds,
  centredPopupAnchor,
} from "../shared/window-geometry";
import { sendToMainWindowRenderers } from "./browser-shell";
import { createRestrictedFetch } from "./restricted-fetch";
import {
  activateStagedDirectory,
  assertExtensionIdentity,
  loadExtensionWithFreshWorker,
  writeJsonAtomic,
  type StagedActivation,
} from "./extension-staging";

const CONFIG_FILENAME = "bramble-firefox-poc.json";
const BRAMBLE_DATA_DIRECTORY = "bramble-firefox-poc";
const STAGING_DIRECTORY = "bramble-firefox-poc/extension";
const RELEASE_DIRECTORY = "bramble-firefox-poc/releases";
const BRAMBLE_POPUP_WIDTH = 500;
const BRAMBLE_POPUP_HEIGHT = 550;
const BRAMBLE_RELEASE_REQUEST_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);
const MAX_BRAMBLE_RELEASE_RESPONSE_BYTES = 40 * 1024 * 1024;
const mainDirectory = dirname(fileURLToPath(import.meta.url));

interface LoadedBrambleExtension {
  id: string;
  name: string;
  version: string;
  url: string;
}

const state: BrambleExtensionState = {
  installed: false,
  loading: false,
  version: null,
  latestVersion: null,
  updateAvailable: false,
  popupOpen: false,
  error: null,
  notice: null,
  permissions: [],
  hostPermissions: [],
  iconDataUrl: null,
};
let loadedExtension: LoadedBrambleExtension | null = null;
// The permission policy allows the camera (video only) on these pages for the Join a device Scan QR.
registerBrambleExtensionIdProvider(() => loadedExtension?.id ?? null);
let popupWindow: BrowserWindow | null = null;
/** Bramble's own detached window ("Continue in a window"), kept apart from the compact popup. */
let detachedWindow: BrowserWindow | null = null;
/** Set while Surffish's quick unlock shows the Touch ID sheet, which takes focus from the popup. */
let popupBlurHold = false;
// Must match QUICK_UNLOCK_CONFIG_FILE in bramble-quick-unlock.ts (kept here so checking it never loads that module).
const QUICK_UNLOCK_CONFIG_FILENAME = "bramble-quick-unlock.json";

/**
 * Hand a Bramble popup to the PIN / Touch ID quick unlock, but only when it has been set up: the
 * module (and its crypto) is imported on demand, so profiles without it pay one existsSync per popup.
 */
function attachQuickUnlock(popup: BrowserWindow): void {
  const extension = loadedExtension;
  if (
    !extension ||
    !existsSync(join(app.getPath("userData"), QUICK_UNLOCK_CONFIG_FILENAME))
  )
    return;
  void import("./bramble-quick-unlock")
    .then((module) =>
      module.attachBrambleQuickUnlock(popup, extension.url, {
        setBlurHold: (hold) => {
          popupBlurHold = hold;
        },
      }),
    )
    .catch((error: unknown) =>
      console.warn(
        "[bramble] quick unlock unavailable:",
        error instanceof Error ? error.message : String(error),
      ),
    );
}
let offscreenWindow: BrowserWindow | null = null;

function isAllowedBrambleReleaseUrl(url: URL): boolean {
  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    BRAMBLE_RELEASE_REQUEST_HOSTS.has(url.hostname)
  );
}

const fetchBrambleRelease = createRestrictedFetch({
  label: "GitHub release",
  isAllowedUrl: isAllowedBrambleReleaseUrl,
  maxResponseBytes: MAX_BRAMBLE_RELEASE_RESPONSE_BYTES,
  getSession: getBrowserSession,
});

function resolveBramblePreload(): string {
  const base = join(mainDirectory, "../preload/bramble-poc");
  if (existsSync(`${base}.cjs`)) return `${base}.cjs`;
  if (existsSync(`${base}.js`)) return `${base}.js`;
  return `${base}.mjs`;
}

let toolbarAnchor: BramblePopupAnchor | undefined;

export function setBrambleToolbarAnchor(
  anchor: BramblePopupAnchor | undefined,
): void {
  toolbarAnchor = anchor;
}

/** A zero-height anchor above the centre of the window content, so the popup lands centred. */
function centredAnchor(
  owner: BaseWindow | undefined,
): BramblePopupAnchor | undefined {
  if (!owner) return undefined;
  const content = owner.getContentBounds();
  return centredPopupAnchor(content, {
    width: BRAMBLE_POPUP_WIDTH,
    height: BRAMBLE_POPUP_HEIGHT,
  });
}

function launcherBounds(
  anchor: BramblePopupAnchor | undefined,
  owner: BaseWindow | undefined,
): { x: number; y: number; width: number; height: number } {
  const display = owner
    ? screen.getDisplayMatching(owner.getBounds())
    : screen.getPrimaryDisplay();
  const area = display.workArea;
  const content = owner?.getContentBounds() ?? area;
  return anchoredPopupBounds(
    anchor,
    content,
    area,
    { width: BRAMBLE_POPUP_WIDTH, height: BRAMBLE_POPUP_HEIGHT },
    screen.getCursorScreenPoint(),
  );
}

function mainWindow(): BaseWindow | undefined {
  const win = getMainWindow();
  return win && !win.isDestroyed() ? win : undefined;
}

function publishState(): void {
  try {
    sendToMainWindowRenderers("browser:bramble:changed", { ...state });
  } catch {
    // A renderer closing during an extension update must not break the main process.
  }
}

function updateState(patch: Partial<BrambleExtensionState>): void {
  Object.assign(state, patch);
  publishState();
}

export function getBramblePocState(): BrambleExtensionState {
  return { ...state };
}

/** The loaded Bramble extension's origin, for main-process bridges that only serve its pages. */
export function brambleExtensionUrl(): string | null {
  return loadedExtension?.url ?? null;
}

interface SavedBrambleConfig {
  sourceDirectory?: string;
  releaseVersion?: string;
  releaseSha256?: string;
}

function configPath(): string {
  return join(app.getPath("userData"), CONFIG_FILENAME);
}

function readSavedBrambleConfig(): SavedBrambleConfig | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath(), "utf8"));
    if (!isRecord(parsed)) return null;
    const config: SavedBrambleConfig = {};
    if (typeof parsed.sourceDirectory === "string")
      config.sourceDirectory = resolve(parsed.sourceDirectory);
    if (
      typeof parsed.releaseVersion === "string" &&
      /^\d+\.\d+\.\d+$/.test(parsed.releaseVersion)
    )
      config.releaseVersion = parsed.releaseVersion;
    if (
      typeof parsed.releaseSha256 === "string" &&
      /^[a-f\d]{64}$/i.test(parsed.releaseSha256)
    )
      config.releaseSha256 = parsed.releaseSha256.toLowerCase();
    return Object.keys(config).length > 0 ? config : null;
  } catch {
    return null;
  }
}

function saveBrambleConfig(config: SavedBrambleConfig): void {
  writeJsonAtomic(configPath(), config);
}

function brambleDirectory(relativePath: string): string {
  return join(app.getPath("userData"), relativePath);
}

function stageBrambleBuild(
  sourceDirectory: string,
  targetDirectory = brambleDirectory(STAGING_DIRECTORY),
): { stagedDirectory: string; version: string } {
  const staged = stageBrambleFirefoxBuild(sourceDirectory, targetDirectory);
  addSurffishQrJoin(staged.stagedDirectory);
  return staged;
}

/** jsQR, minified into out/vendor by electron.vite.config.ts; null in a dev run without a build. */
function readBundledJsQr(): string | null {
  try {
    return readFileSync(join(mainDirectory, "../vendor/jsqr.min.js"), "utf8");
  } catch {
    return null;
  }
}

/**
 * Surffish's "Scan QR" on Bramble's Join a device form (src/shared/bramble-qr-join-page.cjs), plus
 * closing the setup tab once setup is done (src/shared/bramble-setup-close-page.cjs). Both ride in the
 * one staged page script.
 */
function addSurffishQrJoin(stagedDirectory: string): void {
  try {
    addBrambleQrJoin(
      stagedDirectory,
      `${BRAMBLE_QR_JOIN_SOURCE}\n${BRAMBLE_SETUP_CLOSE_SOURCE}`,
      readBundledJsQr(),
    );
  } catch (error) {
    // Optional convenience: Bramble works without it (the pairing code can still be pasted).
    console.warn(
      "[bramble] could not add Scan QR to the Join a device form:",
      error,
    );
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function extensionDetails(
  directory: string,
): Pick<
  BrambleExtensionState,
  "permissions" | "hostPermissions" | "iconDataUrl"
> {
  const manifest = JSON.parse(
    readFileSync(join(directory, "manifest.json"), "utf8"),
  ) as unknown;
  if (!isRecord(manifest))
    throw new Error("Bramble’s staged manifest is not valid.");
  const optionalPermissions = stringList(manifest.optional_permissions).map(
    (permission) => `Optional: ${permission}`,
  );
  const optionalHosts = stringList(manifest.optional_host_permissions).map(
    (permission) => `Optional: ${permission}`,
  );
  const permissions = [
    ...stringList(manifest.permissions),
    ...optionalPermissions,
  ];
  const hostPermissions = [
    ...stringList(manifest.host_permissions),
    ...optionalHosts,
  ];
  const action = isRecord(manifest.action) ? manifest.action : {};
  const actionIcons = isRecord(action.default_icon) ? action.default_icon : {};
  const icons = isRecord(manifest.icons) ? manifest.icons : {};
  const iconPath = [
    actionIcons["32"],
    actionIcons["16"],
    icons["32"],
    icons["48"],
  ].find((candidate) => typeof candidate === "string");
  let iconDataUrl: string | null = null;
  if (typeof iconPath === "string") {
    const root = resolve(directory);
    const candidate = resolve(root, iconPath);
    if (candidate.startsWith(`${root}${sep}`) && existsSync(candidate)) {
      const extension = candidate.toLowerCase().split(".").at(-1);
      const mime =
        extension === "png"
          ? "image/png"
          : extension === "webp"
            ? "image/webp"
            : extension === "jpg" || extension === "jpeg"
              ? "image/jpeg"
              : null;
      if (
        mime &&
        statSync(candidate).isFile() &&
        statSync(candidate).size <= 65_536
      ) {
        iconDataUrl = `data:${mime};base64,${readFileSync(candidate).toString("base64")}`;
      }
    }
  }
  return {
    permissions: [...new Set(permissions)],
    hostPermissions: [...new Set(hostPermissions)],
    iconDataUrl,
  };
}

function disposePopup(): void {
  const current = popupWindow;
  popupWindow = null;
  if (current && !current.isDestroyed()) current.close();
  updateState({ popupOpen: false });
}

function disposeOffscreen(): void {
  const current = offscreenWindow;
  offscreenWindow = null;
  if (current && !current.isDestroyed()) current.close();
}

function disposeDetached(): void {
  const current = detachedWindow;
  detachedWindow = null;
  if (current && !current.isDestroyed()) current.close();
}

/**
 * Bramble asks its worker for `popup.html?detached=1` when the user chooses "Continue in a window".
 * That window has to outlive the popup and stay on screen while the desktop app is in front, so it
 * cannot be routed to the toolbar popup like Bramble's unlock requests are.
 */
function showBrambleDetachedWindow(url: string): void {
  if (detachedWindow && !detachedWindow.isDestroyed()) {
    if (detachedWindow.webContents.getURL() !== url)
      void detachedWindow.loadURL(url).catch(() => {});
    if (detachedWindow.isMinimized()) detachedWindow.restore();
    detachedWindow.show();
    detachedWindow.focus();
    return;
  }
  const owner = mainWindow();
  const window = new BrowserWindow({
    title: "Bramble",
    width: 500,
    height: 600,
    minWidth: 360,
    minHeight: 400,
    show: false,
    autoHideMenuBar: true,
    parent: owner && !owner.isDestroyed() ? owner : undefined,
    webPreferences: {
      session: getBrowserSession(),
      preload: resolveBramblePreload(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  detachedWindow = window;
  window.on("closed", () => {
    if (detachedWindow === window) detachedWindow = null;
  });
  // The detached window shows the same unlock form as the popup, so Surffish's quick unlock
  // (PIN / Touch ID pad) attaches to it too; attachQuickUnlock no-ops without a setup.
  attachQuickUnlock(window);
  void window
    .loadURL(url)
    .then(() => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    })
    .catch((error: unknown) => {
      if (detachedWindow === window) detachedWindow = null;
      if (!window.isDestroyed()) window.close();
      updateState({
        error: `Could not open Bramble’s window: ${error instanceof Error ? error.message : String(error)}`,
      });
    });
}

async function ensureOffscreenDocument(): Promise<void> {
  if (!loadedExtension) throw new Error("Bramble has not been loaded yet.");
  const extension = loadedExtension;
  const offscreenUrl = `${extension.url}offscreen.html`;
  if (
    offscreenWindow &&
    !offscreenWindow.isDestroyed() &&
    offscreenWindow.webContents.getURL() === offscreenUrl
  )
    return;
  disposeOffscreen();

  const host = new BrowserWindow({
    title: "Bramble background services",
    width: 320,
    height: 480,
    show: false,
    skipTaskbar: true,
    parent: mainWindow(),
    webPreferences: {
      session: getBrowserSession(),
      preload: resolveBramblePreload(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  offscreenWindow = host;
  host.on("closed", () => {
    if (offscreenWindow === host) offscreenWindow = null;
  });
  try {
    await host.loadURL(offscreenUrl);
    if (host.isDestroyed())
      throw new Error("Bramble offscreen host window closed while loading.");
  } catch (error) {
    if (offscreenWindow === host) offscreenWindow = null;
    if (!host.isDestroyed()) host.close();
    throw new Error(
      `Could not start Bramble's offscreen crypto host: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

async function replaceStagedBrambleBuild(
  stagedDirectory: string,
  configToSave?: SavedBrambleConfig,
): Promise<void> {
  const finalDirectory = brambleDirectory(STAGING_DIRECTORY);
  const previousExtension = loadedExtension;
  const previousState = { ...state };
  let activation: StagedActivation | null = null;
  const browserSession = getBrowserSession();

  disposePopup();
  disposeDetached();
  closeBrambleExtensionTabs();
  disposeOffscreen();
  try {
    if (previousExtension) {
      browserSession.extensions.removeExtension(previousExtension.id);
      loadedExtension = null;
    }
    activation = activateStagedDirectory(stagedDirectory, finalDirectory);
    const extension = await loadBrambleExtension(finalDirectory);
    loadedExtension = {
      id: extension.id,
      name: extension.name,
      version: extension.version,
      url: extension.url,
    };
    if (previousExtension)
      assertExtensionIdentity(
        previousExtension.id,
        extension.id,
        "Bramble update (vault copy)",
      );
    await ensureOffscreenDocument();
    const details = extensionDetails(finalDirectory);
    if (configToSave) saveBrambleConfig(configToSave);
    updateState({
      installed: true,
      loading: false,
      version: extension.version,
      updateAvailable: state.latestVersion
        ? compareBrambleVersions(state.latestVersion, extension.version) > 0
        : false,
      popupOpen: false,
      error: null,
      permissions: details.permissions,
      hostPermissions: details.hostPermissions,
      iconDataUrl: details.iconDataUrl,
    });
    activation.commit();
  } catch (error) {
    const originalMessage =
      error instanceof Error ? error.message : String(error);
    disposePopup();
    closeBrambleExtensionTabs();
    disposeOffscreen();
    if (loadedExtension) {
      try {
        browserSession.extensions.removeExtension(loadedExtension.id);
      } catch {
        // The extension may already have been removed as part of a failed load.
      }
      loadedExtension = null;
    }
    activation?.rollback();
    let rollbackError = "";
    if (previousExtension && existsSync(finalDirectory)) {
      try {
        const restored = await loadBrambleExtension(finalDirectory);
        if (restored.id !== previousExtension.id)
          throw new Error("the restored extension identity did not match", {
            cause: error,
          });
        loadedExtension = {
          id: restored.id,
          name: restored.name,
          version: restored.version,
          url: restored.url,
        };
        await ensureOffscreenDocument();
      } catch (restoreError) {
        rollbackError = ` Rollback could not reload the previous Bramble build: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}.`;
        loadedExtension = null;
      }
    }
    updateState({
      ...previousState,
      installed: loadedExtension !== null,
      version: loadedExtension
        ? (previousExtension?.version ?? previousState.version)
        : null,
      loading: false,
      permissions: loadedExtension ? previousState.permissions : [],
      hostPermissions: loadedExtension ? previousState.hostPermissions : [],
      iconDataUrl: loadedExtension ? previousState.iconDataUrl : null,
      error: `${originalMessage}${rollbackError}`,
    });
    throw new Error(`${originalMessage}${rollbackError}`, { cause: error });
  }
}

async function loadFromDirectory(
  sourceDirectory: string,
  persistPath: boolean,
): Promise<void> {
  updateState({ loading: true, error: null, notice: null });
  const dataDirectory = brambleDirectory(BRAMBLE_DATA_DIRECTORY);
  mkdirSync(dataDirectory, { recursive: true });
  const temporaryRoot = mkdtempSync(join(dataDirectory, "stage-"));
  try {
    const staged = stageBrambleBuild(
      sourceDirectory,
      join(temporaryRoot, "extension"),
    );
    await replaceStagedBrambleBuild(
      staged.stagedDirectory,
      persistPath ? { sourceDirectory: resolve(sourceDirectory) } : undefined,
    );
  } catch (error) {
    updateState({
      loading: false,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function showBrambleExtensionPage(pageUrl: string): void {
  const extension = loadedExtension;
  if (!extension || !isBrambleExtensionUrl(pageUrl, extension.url)) {
    throw new Error("Only Bramble extension pages can open in Surffish tabs.");
  }
  const tabId = openBrambleExtensionTab(
    pageUrl,
    extension.url,
    resolveBramblePreload(),
  );
  if (!tabId)
    throw new Error("Could not open Bramble’s page in a Surffish tab.");
  disposePopup();
  updateState({ popupOpen: false, error: null });
}

function showBrambleLauncher(
  anchor?: BramblePopupAnchor,
  requestedPageUrl?: string,
): void {
  if (!loadedExtension) throw new Error("Bramble has not been loaded yet.");
  const pageUrl = requestedPageUrl ?? `${loadedExtension.url}popup.html`;
  const owner = mainWindow();
  const bounds = launcherBounds(anchor, owner);
  if (popupWindow && !popupWindow.isDestroyed()) {
    if (popupWindow.webContents.getURL() !== pageUrl) {
      void popupWindow.loadURL(pageUrl).catch((error: unknown) => {
        updateState({
          error: `Could not open Bramble’s UI: ${error instanceof Error ? error.message : String(error)}`,
        });
      });
    }
    popupWindow.setTitle("Bramble");
    popupWindow.setResizable(false);
    popupWindow.setBounds(bounds);
    if (popupWindow.isMinimized()) popupWindow.restore();
    popupWindow.show();
    popupWindow.focus();
    attachQuickUnlock(popupWindow);
    updateState({ popupOpen: true, error: null });
    return;
  }

  const popup = new BrowserWindow({
    title: "Bramble",
    ...bounds,
    useContentSize: true,
    frame: false,
    resizable: false,
    movable: false,
    fullscreenable: false,
    show: false,
    autoHideMenuBar: true,
    parent: owner,
    webPreferences: {
      session: getBrowserSession(),
      preload: resolveBramblePreload(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  popupWindow = popup;
  popup.on("closed", () => {
    if (popupWindow === popup) popupWindow = null;
    updateState({ popupOpen: false });
  });
  popup.webContents.setWindowOpenHandler(({ url }) => {
    // Route trusted extension pages into Surffish tabs instead of separate windows.
    const extension = loadedExtension;
    if (extension && isBrambleExtensionUrl(url, extension.url)) {
      try {
        showBrambleExtensionPage(url);
      } catch (error) {
        updateState({
          error: `Could not open Bramble’s UI: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    return { action: "deny" };
  });
  popup.once("ready-to-show", () => {
    if (popup.isDestroyed()) return;
    popup.setBounds(bounds);
    popup.show();
    updateState({ popupOpen: true });
  });
  popup.on("blur", () => {
    if (popupBlurHold) return;
    if (!popup.isDestroyed() && popup.isVisible()) popup.close();
  });
  popup.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      event.preventDefault();
      if (!popup.isDestroyed()) popup.close();
    }
  });
  void popup.loadURL(pageUrl).catch((error: unknown) => {
    updateState({
      error: `Could not open Bramble’s UI: ${error instanceof Error ? error.message : String(error)}`,
    });
    if (!popup.isDestroyed()) popup.close();
  });
  attachQuickUnlock(popup);
}

function releaseArchivePath(version: string, sha256: string): string {
  return join(
    brambleDirectory(RELEASE_DIRECTORY),
    `bramble_firefox_${version}_${sha256}.zip`,
  );
}

const BRAMBLE_WORKER_STAMP_FILE = "worker-stamp";

const BRAMBLE_WORKER_FILES = [
  "surffish-bramble-background.js",
  BRAMBLE_BROWSER_ALIAS_FILE,
  "background.js",
] as const;

/** Load Bramble with a fresh service worker whenever its worker scripts changed (see extension-staging). */
async function loadBrambleExtension(
  directory: string,
): Promise<Electron.Extension> {
  const stampPath = join(
    brambleDirectory(BRAMBLE_DATA_DIRECTORY),
    BRAMBLE_WORKER_STAMP_FILE,
  );
  return loadExtensionWithFreshWorker(
    getBrowserSession(),
    directory,
    stampPath,
    BRAMBLE_WORKER_FILES,
  );
}

async function loadExistingStagedBuild(directory: string): Promise<void> {
  const manifest = JSON.parse(
    readFileSync(join(directory, "manifest.json"), "utf8"),
  ) as unknown;
  const background =
    isRecord(manifest) && isRecord(manifest.background)
      ? manifest.background
      : {};
  const worker =
    typeof background.service_worker === "string"
      ? background.service_worker
      : "";
  if (
    !isRecord(manifest) ||
    manifest.name !== "Bramble" ||
    typeof manifest.version !== "string" ||
    worker !== "surffish-bramble-background.js" ||
    !existsSync(join(directory, worker)) ||
    !existsSync(join(directory, "surffish-bramble-browser-alias.js")) ||
    !existsSync(join(directory, "popup.html"))
  ) {
    throw new Error(
      "The saved Bramble install is incomplete. Use Settings → Bramble to install a verified release.",
    );
  }
  // Refresh Surffish's own compatibility shim so fixes reach builds staged by an older Surffish.
  writeFileSync(
    join(directory, BRAMBLE_BROWSER_ALIAS_FILE),
    BRAMBLE_BROWSER_ALIAS_SOURCE,
  );
  addSurffishQrJoin(directory);
  try {
    const extension = await loadBrambleExtension(directory);
    loadedExtension = {
      id: extension.id,
      name: extension.name,
      version: extension.version,
      url: extension.url,
    };
    await ensureOffscreenDocument();
    const details = extensionDetails(directory);
    updateState({
      installed: true,
      loading: false,
      version: extension.version,
      popupOpen: false,
      error: null,
      permissions: details.permissions,
      hostPermissions: details.hostPermissions,
      iconDataUrl: details.iconDataUrl,
    });
  } catch (error) {
    disposeOffscreen();
    if (loadedExtension) {
      try {
        getBrowserSession().extensions.removeExtension(loadedExtension.id);
      } catch {
        /* Extension may already be removed; preserve the primary operation result. */
      }
      loadedExtension = null;
    }
    throw error;
  }
}

async function loadSavedRelease(config: SavedBrambleConfig): Promise<void> {
  if (!config.releaseVersion || !config.releaseSha256)
    throw new Error(
      "The saved Bramble release metadata is incomplete. Install a fresh verified release from Settings.",
    );
  const archivePath = releaseArchivePath(
    config.releaseVersion,
    config.releaseSha256,
  );
  const archive = readFileSync(archivePath);
  if (sha256Hex(archive) !== config.releaseSha256)
    throw new Error(
      "The saved Bramble release archive failed its SHA-256 integrity check. Reinstall Bramble from Settings.",
    );
  const temporaryRoot = mkdtempSync(
    join(brambleDirectory(BRAMBLE_DATA_DIRECTORY), "load-"),
  );
  try {
    const sourceDirectory = join(temporaryRoot, "source");
    extractBrambleFirefoxArchive(archive, sourceDirectory);
    const manifest = JSON.parse(
      readFileSync(join(sourceDirectory, "manifest.json"), "utf8"),
    ) as unknown;
    if (!isRecord(manifest) || manifest.version !== config.releaseVersion)
      throw new Error(
        "The saved Bramble version did not match its release record.",
      );
    const staged = stageBrambleBuild(
      sourceDirectory,
      join(temporaryRoot, "extension"),
    );
    await replaceStagedBrambleBuild(staged.stagedDirectory);
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

export async function initializeBramblePoc(): Promise<void> {
  const developmentSource =
    process.env.SURFFISH_BRAMBLE_POC_DEV_AUTOLOAD === "1"
      ? process.env.SURFFISH_BRAMBLE_EXTENSION_DIR
      : undefined;
  if (!app.isPackaged && developmentSource) {
    await loadFromDirectory(developmentSource, false);
    return;
  }

  const savedConfig = readSavedBrambleConfig();
  if (!savedConfig) {
    if (existsSync(configPath()))
      updateState({
        error:
          "Surffish could not read the saved Bramble configuration. Reinstall Bramble from Settings.",
      });
    else if (existsSync(brambleDirectory(STAGING_DIRECTORY))) {
      updateState({
        error:
          "Bramble files exist in this Surffish profile, but its verified install record is missing. Reinstall from Settings → Bramble to restore it safely.",
      });
    }
    return;
  }
  updateState({ loading: true, error: null });
  try {
    if (savedConfig.releaseVersion || savedConfig.releaseSha256) {
      await loadSavedRelease(savedConfig);
      return;
    }
    const sourceDirectory = savedConfig.sourceDirectory;
    if (sourceDirectory && existsSync(sourceDirectory)) {
      await loadFromDirectory(sourceDirectory, false);
      return;
    }
    const stagedDirectory = brambleDirectory(STAGING_DIRECTORY);
    if (existsSync(stagedDirectory)) {
      await loadExistingStagedBuild(stagedDirectory);
      return;
    }
    updateState({
      loading: false,
      error:
        "The saved Bramble build is unavailable. Open Settings → Bramble to install the latest verified release.",
    });
  } catch (error) {
    updateState({
      loading: false,
      installed: false,
      version: null,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function checkForBrambleUpdates(): Promise<BrambleExtensionState> {
  if (state.loading) return getBramblePocState();
  updateState({ loading: true, error: null, notice: null });
  try {
    const release = await fetchLatestBrambleFirefoxRelease(fetchBrambleRelease);
    const updateAvailable =
      state.installed &&
      state.version !== null &&
      compareBrambleVersions(release.version, state.version) > 0;
    updateState({
      loading: false,
      latestVersion: release.version,
      updateAvailable,
      error: null,
      notice: state.installed
        ? updateAvailable
          ? `Bramble ${release.version} is available.`
          : `Bramble ${state.version} is up to date.`
        : `Bramble ${release.version} is ready to install.`,
    });
  } catch (error) {
    updateState({
      loading: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return getBramblePocState();
}

export async function installLatestBramble(): Promise<BrambleExtensionState> {
  if (state.loading) return getBramblePocState();
  updateState({ loading: true, error: null, notice: null });
  let temporaryRoot: string | null = null;
  let writtenArchivePath: string | null = null;
  try {
    const release = await fetchLatestBrambleFirefoxRelease(fetchBrambleRelease);
    const updateAvailable =
      state.installed &&
      state.version !== null &&
      compareBrambleVersions(release.version, state.version) > 0;
    updateState({ latestVersion: release.version, updateAvailable });
    if (state.installed && state.version === release.version) {
      updateState({
        loading: false,
        updateAvailable: false,
        notice: `Bramble ${release.version} is already installed.`,
      });
      return getBramblePocState();
    }

    const verified = await downloadVerifiedBrambleFirefoxRelease(
      fetchBrambleRelease,
      release,
    );
    const dataDirectory = brambleDirectory(BRAMBLE_DATA_DIRECTORY);
    mkdirSync(dataDirectory, { recursive: true });
    temporaryRoot = mkdtempSync(join(dataDirectory, "install-"));
    const sourceDirectory = join(temporaryRoot, "source");
    extractBrambleFirefoxArchive(verified.archive, sourceDirectory);
    const sourceManifest = JSON.parse(
      readFileSync(join(sourceDirectory, "manifest.json"), "utf8"),
    ) as unknown;
    const adaptedManifest = adaptBrambleFirefoxManifest(sourceManifest);
    if (
      !isRecord(sourceManifest) ||
      sourceManifest.version !== release.version ||
      adaptedManifest.name !== "Bramble"
    ) {
      throw new Error(
        "The downloaded Bramble manifest did not match the selected Firefox release.",
      );
    }
    const requestedPermissions = [
      ...stringList(sourceManifest.permissions),
      ...stringList(sourceManifest.optional_permissions).map(
        (permission) => `Optional: ${permission}`,
      ),
    ];
    const requestedHosts = [
      ...stringList(sourceManifest.host_permissions),
      ...stringList(sourceManifest.optional_host_permissions).map(
        (permission) => `Optional: ${permission}`,
      ),
    ];
    const confirmationOptions = {
      type: "warning" as const,
      title: `${state.installed ? "Update" : "Install"} Bramble ${release.version}?`,
      message:
        "Surffish will load Bramble’s Firefox extension build from its GitHub release.",
      detail: [
        `Integrity: the ZIP matches the release’s SHA256SUMS file${release.githubDigest ? " and GitHub’s asset SHA-256 digest" : ""}. This Firefox release does not publish a detached maintainer signature.`,
        `Requested extension permissions: ${requestedPermissions.join(", ") || "none"}.`,
        `Requested site access: ${requestedHosts.join(", ") || "none"}.`,
        "Bramble requests access to all websites for autofill and its passkey bridge. The Firefox-only identity permission is removed by Surffish; Bramble’s Google Drive/OAuth backup is unsupported here.",
        "“Create your vault” from the toolbar and Setup / customize in Integrations open Bramble’s options page in a regular Surffish browser tab. Updating replaces extension files but keeps the existing browser profile and vault storage.",
      ].join("\n\n"),
      buttons: ["Cancel", `${state.installed ? "Update" : "Install"} Bramble`],
      defaultId: 1,
      cancelId: 0,
      noLink: true,
    };
    const owner = mainWindow();
    const confirmation = owner
      ? await dialog.showMessageBox(owner, confirmationOptions)
      : await dialog.showMessageBox(confirmationOptions);
    if (confirmation.response !== 1) {
      updateState({
        loading: false,
        notice: "Bramble installation was cancelled.",
      });
      return getBramblePocState();
    }

    const staged = stageBrambleBuild(
      sourceDirectory,
      join(temporaryRoot, "extension"),
    );
    const archivePath = releaseArchivePath(release.version, verified.sha256);
    mkdirSync(dirname(archivePath), { recursive: true });
    if (!existsSync(archivePath)) {
      writeFileSync(archivePath, verified.archive, { mode: 0o600, flag: "wx" });
      writtenArchivePath = archivePath;
    } else if (sha256Hex(readFileSync(archivePath)) !== verified.sha256) {
      throw new Error(
        "A different Bramble archive already occupies the verified release path.",
      );
    }
    await replaceStagedBrambleBuild(staged.stagedDirectory, {
      releaseVersion: release.version,
      releaseSha256: verified.sha256,
    });
    updateState({
      latestVersion: release.version,
      updateAvailable: false,
      notice: `Bramble ${release.version} installed and verified.`,
    });
  } catch (error) {
    if (writtenArchivePath) rmSync(writtenArchivePath, { force: true });
    updateState({
      loading: false,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (temporaryRoot) rmSync(temporaryRoot, { recursive: true, force: true });
  }
  return getBramblePocState();
}

export async function openBramblePoc(
  anchor?: BramblePopupAnchor,
): Promise<BrambleExtensionState> {
  if (state.loading) return getBramblePocState();
  if (!loadedExtension) {
    updateState({
      error:
        "Bramble is not installed in this Surffish profile. Use the Bramble toolbar icon or Settings → Bramble to install the verified release.",
    });
    return getBramblePocState();
  }
  if (loadedExtension) {
    try {
      await ensureOffscreenDocument();
      showBrambleLauncher(anchor);
    } catch (error) {
      updateState({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return getBramblePocState();
}

export async function openBrambleSetup(): Promise<BrambleExtensionState> {
  if (state.loading) return getBramblePocState();
  if (!loadedExtension) {
    updateState({
      error: "Install Bramble from Settings before opening Bramble setup.",
    });
    return getBramblePocState();
  }
  if (loadedExtension) {
    try {
      await ensureOffscreenDocument();
      showBrambleExtensionPage(`${loadedExtension.url}options.html`);
    } catch (error) {
      updateState({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return getBramblePocState();
}

export async function openBrambleOptionsFromUi(
  sourceWindow: BrowserWindow | null,
  sourceContents: WebContents,
): Promise<void> {
  const isUiWindow =
    !!sourceWindow &&
    (sourceWindow === popupWindow || sourceWindow === detachedWindow) &&
    !sourceWindow.isDestroyed();
  if (!isUiWindow && !isBrambleExtensionTab(sourceContents)) {
    throw new Error("Only a Bramble UI page can open Bramble Setup / Restore.");
  }
  await openBrambleSetup();
}

/**
 * Bramble's setup tab says setup is done (bramble-setup-close-page.cjs saw the done screen and a vault
 * this page created). Only that tab can ask, only on options.html without ?screen=, and only while
 * Bramble really has a vault; then the tab closes (the last tab of a window becomes a New Tab).
 */
export async function closeBrambleSetupTab(
  sender: WebContents,
  senderFrame: Electron.WebFrameMain | null,
): Promise<boolean> {
  const extension = loadedExtension;
  if (
    !extension ||
    !senderFrame ||
    senderFrame !== sender.mainFrame ||
    sender.isDestroyed()
  )
    return false;
  if (
    !isBrambleSetupPageUrl(senderFrame.url, extension.url) ||
    !isBrambleExtensionTab(sender)
  )
    return false;
  let vault: ReturnType<typeof classifyBrambleVaultProbe>;
  try {
    vault = classifyBrambleVaultProbe(
      await evaluateInBrambleExtensionPage(BRAMBLE_VAULT_PROBE_SCRIPT),
    );
  } catch {
    vault = "unknown";
  }
  if (
    vault !== "present" ||
    sender.isDestroyed() ||
    !isBrambleExtensionTab(sender)
  )
    return false;
  return closeTabKeepingWindow(sender);
}

/**
 * chrome.tabs from Bramble's popup, its detached window, or one of its pages in a Surffish tab
 * (Settings → Backups → Restore and Import call tabs.create), or null for any other sender
 * (the offscreen host, web pages, frames).
 */
export function brambleTabsCallerForSender(
  sender: WebContents,
  senderFrame: Electron.WebFrameMain | null,
): ExtensionTabsCaller | null {
  const extension = loadedExtension;
  if (
    !extension ||
    !senderFrame ||
    senderFrame !== sender.mainFrame ||
    sender.isDestroyed()
  )
    return null;
  if (!isBrambleExtensionUrl(senderFrame.url, extension.url)) return null;
  const fromUiWindow = [popupWindow, detachedWindow].some(
    (window) =>
      !!window && !window.isDestroyed() && window.webContents === sender,
  );
  if (!fromUiWindow && !isBrambleExtensionTab(sender)) return null;
  const declared = (list: readonly string[]) =>
    list.filter((entry) => !entry.startsWith("Optional: "));
  return {
    id: extension.id,
    extensionUrl: extension.url,
    access: {
      permissions: declared(state.permissions),
      hostPermissions: declared(state.hostPermissions),
    },
    pagePreloadPath: resolveBramblePreload(),
    owner: "bramble",
    sender,
    // Like Chrome, switching tabs closes the toolbar popup (Bramble's openSetup also closes itself).
    // Deferred so the popup still gets the reply it is awaiting.
    onActiveTabSwitch: () => {
      const current = popupWindow;
      if (!current) return;
      setImmediate(() => {
        if (popupWindow === current) disposePopup();
      });
    },
  };
}

/** True for Bramble's hidden offscreen host, the only page allowed to ask for the pop-out. */
export function isBrambleOffscreenSource(
  win: BrowserWindow | null,
  contents: WebContents,
): boolean {
  return (
    !!loadedExtension &&
    !!win &&
    win === offscreenWindow &&
    !contents.isDestroyed() &&
    isBrambleExtensionUrl(contents.getURL(), loadedExtension.url)
  );
}

/**
 * Open Bramble's popup for a background windows.create (the autofill "Vault locked" row, passkey
 * unlock). Electron has no chrome.windows, so this reuses the toolbar launcher, anchored like it.
 */
export async function openBramblePopoutFromBackground(
  requestedUrl: string,
  reason = "",
): Promise<void> {
  const extension = loadedExtension;
  if (!extension) throw new Error("Bramble has not been loaded yet.");
  // Unlock-only windows stay compact so Surffish's quick unlock can sit over Bramble's form;
  // settings and form windows are the "Continue in a window" case and need a real window.
  if (requestedUrl && !isBrambleExtensionUrl(requestedUrl, extension.url))
    throw new Error("Bramble can only open its own pages.");
  if (
    reason !== "unlock" &&
    isBrambleDetachedPopoutUrl(requestedUrl, extension.url)
  ) {
    showBrambleDetachedWindow(requestedUrl);
    return;
  }
  const pageUrl = `${extension.url}popup.html`;
  const owner = mainWindow();
  if (owner && !owner.isDestroyed() && owner.isMinimized()) owner.restore();
  // Attach to the toolbar's Bramble button like a toolbar click; with no button on screen,
  // centre over the window instead of dropping it wherever the cursor happens to be.
  showBrambleLauncher(toolbarAnchor ?? centredAnchor(owner), pageUrl);
}

export function closeBramblePopoutFromBackground(): void {
  disposePopup();
}

export function isBrambleUiWindow(win: BrowserWindow | null): boolean {
  return !!win && (win === popupWindow || win === detachedWindow);
}

/**
 * Bramble's own pages that may use the privileged bridges (clipboard, native biometrics, the
 * desktop-app link): the toolbar popup, the detached "Continue in a window" window, the hidden
 * offscreen host, and Bramble's pages in Surffish tabs. The detached window matters: it is a
 * real Bramble page (vault unlock, Desktop app link), so excluding it rejected its biometrics
 * and native-messaging calls with "Only a Bramble extension UI page can use native biometrics."
 */
export function isBrambleTrustedSource(
  win: BrowserWindow | null,
  contents: WebContents,
): boolean {
  if (
    !loadedExtension ||
    contents.isDestroyed() ||
    !isBrambleExtensionUrl(contents.getURL(), loadedExtension.url)
  )
    return false;
  return (
    win === popupWindow ||
    win === detachedWindow ||
    win === offscreenWindow ||
    isBrambleExtensionTab(contents)
  );
}

export function writeBrambleClipboardText(text: string): void {
  clipboard.writeText(text);
}

// ---------------------------------------------------------------------------
// Toolbar context menu (Alt-click / right-click on the Bramble toolbar button)

export type BrambleMenuAction = ExtensionToolbarMenuAction | null;

/**
 * Edge-style menu for the built-in Bramble toolbar button. Open/Setup/Install/Update run here;
 * pin, manage and customize report back so the renderer (which owns the pin map and the
 * settings surface) can apply them.
 */
export function showBrambleMenu(options: {
  pinned: boolean;
}): Promise<BrambleMenuAction> {
  return new Promise((resolve) => {
    let action: BrambleMenuAction = null;
    const installed = state.installed && !!loadedExtension;
    const template: MenuItemConstructorOptions[] = buildBrambleMenu(
      {
        installed,
        hostPermissions: [
          ...new Set(
            state.hostPermissions.map((pattern) =>
              pattern.replace(/^Optional: /, ""),
            ),
          ),
        ],
        pinned: options.pinned,
        updateAvailable: state.updateAvailable,
        busy: state.loading,
      },
      {
        open: () => {
          void openBramblePoc();
        },
        setup: () => {
          void openBrambleSetup();
        },
        install: () => {
          void installLatestBramble();
        },
        installUpdate: () => {
          void installLatestBramble();
        },
        checkForUpdates: () => {
          void checkForBrambleUpdates();
        },
        togglePin: () => {
          action = "toggle-pin";
        },
        manage: () => {
          action = "manage";
        },
        customize: () => {
          action = "customize";
        },
      },
    );
    const menu = Menu.buildFromTemplate(template);
    menu.popup({
      window: mainWindow(),
      callback: () => resolve(action),
    });
  });
}

export function setBramblePopupBlurHold(hold: boolean): void {
  popupBlurHold = hold;
}

export function disposeBramblePoc(): void {
  disposePopup();
  disposeDetached();
  disposeOffscreen();
  // A staged build going away takes its native pipes with it; they belong to this extension.
  void import("./bramble-native-messaging")
    .then((module) => module.closeAllBrambleNativePorts())
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Login bridge for the native Google sign-in window.
//
// Bramble's background answers AUTOFILL_FIND (summaries for a hostname) and
// AUTOFILL_FETCH (one entry's secret) only for extension-origin senders, so
// the request is sent from Bramble's own offscreen page. Surffish only
// fetches ids that the latest FIND for that hostname returned, keeping the
// fill scoped to the hostname even though FETCH itself is unscoped.

export interface BrambleLoginSummary {
  id: string;
  label: string;
}
export type BrambleLoginList =
  | { status: "ok"; logins: BrambleLoginSummary[] }
  | { status: "locked" | "unavailable" };
export interface BrambleLoginSecret {
  username: string;
  password: string;
  totp: string;
}

interface BrambleEnvelope {
  ok: boolean;
  data?: unknown;
  error?: string;
}

const BRAMBLE_OFFERED_TTL_MS = 2 * 60 * 1000;
let offeredLogins: { hostname: string; ids: Set<string>; at: number } | null =
  null;

async function sendBrambleBackgroundMessage(
  message: Record<string, unknown>,
): Promise<BrambleEnvelope> {
  await ensureOffscreenDocument();
  const host = offscreenWindow;
  if (!host || host.isDestroyed())
    throw new Error("Bramble offscreen page is not running.");
  const script = `new Promise((resolve) => {
    const runtime = globalThis.chrome?.runtime ?? globalThis.browser?.runtime
    if (!runtime) return resolve({ ok: false, error: 'no runtime' })
    runtime.sendMessage(${JSON.stringify(message)}, (response) => {
      const error = globalThis.chrome?.runtime?.lastError
      resolve(response ?? { ok: false, error: error?.message ?? 'no response' })
    })
  })`;
  const response = (await host.webContents.executeJavaScript(
    script,
    true,
  )) as unknown;
  return response && typeof response === "object"
    ? (response as BrambleEnvelope)
    : { ok: false, error: "bad response" };
}

/**
 * Evaluate a read-only script in Bramble's own offscreen extension page (its origin, so it can read
 * chrome.storage.local) and return what it resolves to. Null when Bramble is not loaded. Used by the
 * quick unlock to check that a vault exists; the offscreen page already runs whenever Bramble does.
 */
export async function evaluateInBrambleExtensionPage(
  script: string,
): Promise<unknown> {
  if (!loadedExtension) return null;
  await ensureOffscreenDocument();
  const host = offscreenWindow;
  if (!host || host.isDestroyed()) return null;
  return (await host.webContents.executeJavaScript(script, true)) as unknown;
}

export async function findBrambleLogins(
  hostname: string,
): Promise<BrambleLoginList> {
  offeredLogins = null;
  if (!loadedExtension) return { status: "unavailable" };
  try {
    const response = await sendBrambleBackgroundMessage({
      type: "AUTOFILL_FIND",
      payload: { hostname, hasLogin: true },
    });
    if (!response.ok || !isRecord(response.data))
      return { status: "unavailable" };
    if (response.data.locked === true) {
      try {
        app.focus({ steal: true });
        await openBramblePoc();
      } catch {
        /* the helper tells the user to unlock */
      }
      return { status: "locked" };
    }
    const logins = (
      Array.isArray(response.data.logins) ? response.data.logins : []
    )
      .filter(isRecord)
      .filter((entry) => typeof entry.id === "string")
      .map((entry) => {
        const name = typeof entry.name === "string" ? entry.name : "Google";
        const user =
          typeof entry.secondary === "string" && entry.secondary
            ? entry.secondary
            : "";
        return {
          id: entry.id as string,
          label: user ? `${user} — ${name}` : name,
        };
      });
    offeredLogins = {
      hostname,
      ids: new Set(logins.map((login) => login.id)),
      at: Date.now(),
    };
    return { status: "ok", logins };
  } catch (error) {
    console.warn(
      "[bramble] login lookup for the sign-in window failed:",
      error instanceof Error ? error.message : String(error),
    );
    return { status: "unavailable" };
  }
}

export async function fetchBrambleLogin(
  hostname: string,
  id: string,
): Promise<BrambleLoginSecret | null> {
  const offered = offeredLogins;
  if (
    !offered ||
    offered.hostname !== hostname ||
    !offered.ids.has(id) ||
    Date.now() - offered.at > BRAMBLE_OFFERED_TTL_MS
  )
    return null;
  try {
    const response = await sendBrambleBackgroundMessage({
      type: "AUTOFILL_FETCH",
      payload: { entryId: id },
    });
    if (
      !response.ok ||
      !isRecord(response.data) ||
      response.data.kind !== "login"
    )
      return null;
    const { username, password, totp } = response.data;
    return {
      username: typeof username === "string" ? username : "",
      password: typeof password === "string" ? password : "",
      totp: typeof totp === "string" ? totp : "",
    };
  } catch {
    return null;
  }
}
