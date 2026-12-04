/**
 * Main-process side of Bramble's desktop-app link.
 *
 * Surffish does not have Chromium's native messaging. When Bramble asks for the optional
 * `nativeMessaging` permission we show our own confirmation, remember the answer, and — once
 * granted — spawn the `bramble-proxy` binary named in the native host manifest the Bramble
 * desktop app installed for the browsers on this computer. Frames travel between that process
 * and Bramble's extension contexts through the preload bridges; this module never reads vault
 * data, it only pumps length-prefixed JSON.
 *
 * Nothing is loaded at startup: the first Bramble IPC call imports this module.
 */
import { ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import {
  app,
  BrowserWindow,
  dialog,
  webContents as allWebContents,
} from "electron";
import { brambleExtensionUrl } from "./bramble-poc";
import { writeJsonAtomic } from "./extension-staging";
import {
  BRAMBLE_NATIVE_EVENT_CHANNEL,
  BRAMBLE_NATIVE_HOST,
  BRAMBLE_NATIVE_MAX_FRAME,
  BRAMBLE_NATIVE_ORIGIN,
  type BrambleNativeEvent,
  type BrambleNativeHostManifest,
  decodeBrambleNativeFrames,
  encodeBrambleNativeFrame,
  parseBrambleNativeHostManifest,
} from "../shared/bramble-native-messaging";

const CONFIG_FILENAME = "bramble-native-messaging.json";
const HOST_FILE = `${BRAMBLE_NATIVE_HOST}.json`;
const REGISTRY_KEYS = [
  `Software\\Google\\Chrome\\NativeMessagingHosts\\${BRAMBLE_NATIVE_HOST}`,
  `Software\\Chromium\\NativeMessagingHosts\\${BRAMBLE_NATIVE_HOST}`,
  `Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${BRAMBLE_NATIVE_HOST}`,
  `Software\\Microsoft\\Edge\\NativeMessagingHosts\\${BRAMBLE_NATIVE_HOST}`,
  `Software\\Mozilla\\NativeMessagingHosts\\${BRAMBLE_NATIVE_HOST}`,
];
const execFileAsync = promisify(execFile);

interface NativePort {
  id: string;
  child: ChildProcess;
  pending: Uint8Array;
  stderr: string;
  closed: boolean;
}

interface PermissionState {
  nativeMessaging?: boolean;
}

const ports = new Map<string, NativePort>();
let granted: boolean | null = null;
let pendingRequest: Promise<boolean> | null = null;

function configPath(): string {
  return join(app.getPath("userData"), CONFIG_FILENAME);
}

function readPermission(): boolean {
  if (granted !== null) return granted;
  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath(), "utf8"));
    granted =
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as PermissionState).nativeMessaging === true;
  } catch {
    granted = false;
  }
  return granted;
}

function savePermission(value: boolean): void {
  granted = value;
  writeJsonAtomic(configPath(), {
    nativeMessaging: value,
  } satisfies PermissionState);
}

/** Only Bramble's own extension pages are told about permissions and native ports. */
function sendToBramblePages(event: BrambleNativeEvent): void {
  const extensionUrl = brambleExtensionUrl();
  if (!extensionUrl) return;
  for (const contents of allWebContents.getAllWebContents()) {
    // Extension pages can carry a hash or a query; compare the origin like the other guards do.
    const url = contents.isDestroyed() ? "" : (contents.mainFrame?.url ?? "");
    if (!url.startsWith(extensionUrl)) continue;
    try {
      contents.send(BRAMBLE_NATIVE_EVENT_CHANNEL, event);
    } catch {
      // A page closing during a native frame must not take the host down with it.
    }
  }
}

/** Where Bramble's desktop app writes its Chromium/Firefox host manifests. */
function manifestDirectories(): string[] {
  const home = homedir();
  const config =
    process.env.XDG_CONFIG_HOME && isAbsolute(process.env.XDG_CONFIG_HOME)
      ? process.env.XDG_CONFIG_HOME
      : join(home, ".config");
  const directories: string[] = [];
  const add = (...parts: string[]) => directories.push(join(...parts));
  if (process.platform === "darwin") {
    for (const browser of [
      "Google/Chrome",
      "Google/Chrome Beta",
      "Google/Chrome Canary",
      "Chromium",
      "BraveSoftware/Brave-Browser",
      "Microsoft Edge",
      "Vivaldi",
      "Arc/User Data",
      "com.operasoftware.Opera",
    ])
      add(
        home,
        "Library",
        "Application Support",
        browser,
        "NativeMessagingHosts",
      );
    add(
      home,
      "Library",
      "Application Support",
      "Mozilla",
      "NativeMessagingHosts",
    );
  } else if (process.platform === "linux") {
    for (const browser of [
      "google-chrome",
      "google-chrome-beta",
      "google-chrome-unstable",
      "chromium",
      "BraveSoftware/Brave-Browser",
      "BraveSoftware/Brave-Browser-Beta",
      "microsoft-edge",
      "vivaldi",
      "opera",
    ])
      add(config, browser, "NativeMessagingHosts");
    add(home, ".mozilla", "native-messaging-hosts");
  }
  return directories;
}

/** Bounded home scan for browsers installed outside the standard tables (Flatpak, portable builds). */
function findHostFilesInHome(): string[] {
  const found: string[] = [];
  const queue: Array<{ path: string; depth: number }> = [
    { path: homedir(), depth: 0 },
  ];
  let visited = 0;
  while (queue.length > 0 && visited < 6000) {
    const current = queue.shift()!;
    visited++;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(current.path, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (
        entry.name === HOST_FILE &&
        current.path.endsWith("NativeMessagingHosts")
      )
        found.push(join(current.path, entry.name));
      else if (
        entry.isDirectory() &&
        current.depth < 6 &&
        !entry.name.startsWith(".") &&
        entry.name !== "node_modules" &&
        entry.name !== "Cache" &&
        entry.name !== "Caches"
      )
        queue.push({
          path: join(current.path, entry.name),
          depth: current.depth + 1,
        });
    }
  }
  return found;
}

async function windowsRegistryPaths(): Promise<string[]> {
  if (process.platform !== "win32") return [];
  const found: string[] = [];
  for (const key of REGISTRY_KEYS) {
    try {
      const { stdout } = await execFileAsync("reg", ["query", key, "/ve"], {
        timeout: 2000,
        windowsHide: true,
      });
      const value = stdout.match(/REG_SZ\s+(.+)$/m)?.[1]?.trim();
      if (value) found.push(value);
    } catch {
      // A browser that is not installed has no key; nothing to report.
    }
  }
  return found;
}

/**
 * Bramble only writes host manifests for browsers it knows. A Surffish-only machine still has the
 * proxy beside (or installed with) the desktop app, so fall back to those exact known locations.
 * Nothing else is ever executed on the extension's behalf.
 */
function bundledProxyPaths(): string[] {
  const home = homedir();
  if (process.platform === "darwin") {
    const roots = [
      "/Applications/Bramble.app",
      join(home, "Applications", "Bramble.app"),
    ];
    return roots.flatMap((root) => [
      join(root, "Contents", "Helpers", "bramble-proxy"),
      join(root, "Contents", "MacOS", "bramble-proxy"),
    ]);
  }
  if (process.platform === "linux") {
    return [
      "/usr/bin/bramble-proxy",
      "/usr/local/bin/bramble-proxy",
      "/opt/Bramble/bramble-proxy",
      join(home, ".local", "share", "app.bramble.desktop", "bramble-proxy"),
    ];
  }
  const local = process.env.LOCALAPPDATA;
  return local
    ? [
        join(local, "Programs", "Bramble", "bramble-proxy.exe"),
        join(local, "app.bramble.desktop", "bramble-proxy.exe"),
      ]
    : [];
}

async function findBrambleHost(): Promise<BrambleNativeHostManifest | null> {
  const files = [
    ...manifestDirectories().map((directory) => join(directory, HOST_FILE)),
    ...(await windowsRegistryPaths()),
    ...findHostFilesInHome(),
  ];
  for (const file of files) {
    if (!isAbsolute(file) || !existsSync(file)) continue;
    try {
      const manifest = parseBrambleNativeHostManifest(
        JSON.parse(readFileSync(file, "utf8")),
      );
      if (!manifest || !isAbsolute(manifest.path) || !existsSync(manifest.path))
        continue;
      if (!statSync(manifest.path).isFile()) continue;
      return manifest;
    } catch {
      // Another browser's stale or half-written manifest must not stop the search.
    }
  }
  for (const path of bundledProxyPaths()) {
    if (existsSync(path) && statSync(path).isFile()) return { path };
  }
  return null;
}

export function isBrambleNativePermissionGranted(): boolean {
  return readPermission();
}

export async function requestBrambleNativePermission(
  owner: BrowserWindow | null,
): Promise<boolean> {
  if (readPermission()) return true;
  if (pendingRequest) return pendingRequest;
  pendingRequest = (async () => {
    const window = owner && !owner.isDestroyed() ? owner : null;
    const options: Electron.MessageBoxOptions = {
      type: "question",
      buttons: ["Allow", "Don’t Allow"],
      defaultId: 0,
      cancelId: 1,
      title: "Bramble desktop app",
      message: "Allow Bramble to connect to the desktop app?",
      detail:
        "Bramble in Surffish will use the Bramble desktop app on this computer for your vault. Only allow this if you trust the desktop app.",
    };
    const { response } = window
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options);
    const allowed = response === 0;
    if (allowed) setBrambleNativePermission(true);
    return allowed;
  })();
  try {
    return await pendingRequest;
  } finally {
    pendingRequest = null;
  }
}

export function setBrambleNativePermission(grantedNow: boolean): void {
  if (readPermission() === grantedNow) return;
  savePermission(grantedNow);
  if (!grantedNow) closeAllBrambleNativePorts();
  sendToBramblePages({ kind: "permission", granted: grantedNow });
}

function closePort(port: NativePort, reason?: string): void {
  if (port.closed) return;
  port.closed = true;
  ports.delete(port.id);
  try {
    port.child.kill();
  } catch {
    // Already gone.
  }
  sendToBramblePages({
    kind: "dead",
    portId: port.id,
    reason: reason || port.stderr.trim().split("\n").pop() || "disconnected",
  });
}

export async function openBrambleNativePort(
  portId: string,
  host: string,
): Promise<void> {
  if (host !== BRAMBLE_NATIVE_HOST)
    throw new Error(`No such native application ${host}`);
  if (!readPermission())
    throw new Error(
      "Bramble needs that permission to talk to the desktop app.",
    );
  if (ports.has(portId)) throw new Error("Native port already open.");
  const manifest = await findBrambleHost();
  if (!manifest)
    throw new Error(`No such native application ${BRAMBLE_NATIVE_HOST}`);

  const child = spawn(manifest.path, [BRAMBLE_NATIVE_ORIGIN], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const port: NativePort = {
    id: portId,
    child,
    pending: new Uint8Array(),
    stderr: "",
    closed: false,
  };
  ports.set(portId, port);

  child.stdout?.on("data", (chunk: Buffer) => {
    if (port.closed) return;
    try {
      const input = new Uint8Array(port.pending.byteLength + chunk.byteLength);
      input.set(port.pending);
      input.set(chunk, port.pending.byteLength);
      const { frames, rest } = decodeBrambleNativeFrames(input);
      port.pending = rest;
      if (port.pending.byteLength > BRAMBLE_NATIVE_MAX_FRAME + 4) {
        closePort(port, "The native host sent an oversized frame.");
        return;
      }
      for (const frame of frames)
        sendToBramblePages({ kind: "frame", portId, frame });
    } catch (error) {
      closePort(
        port,
        error instanceof Error ? error.message : "Invalid native frame",
      );
    }
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    port.stderr = (port.stderr + chunk.toString("utf8")).slice(-4096);
  });
  child.on("error", (error) => closePort(port, error.message));
  child.on("exit", (code) =>
    closePort(port, `Native messaging host exited (${code ?? "signal"})`),
  );
}

export async function postBrambleNativeFrame(
  portId: string,
  frame: unknown,
): Promise<void> {
  const port = ports.get(portId);
  if (!port || port.closed || !port.child.stdin?.writable)
    throw new Error("The Bramble native port is closed.");
  const bytes = encodeBrambleNativeFrame(frame);
  await new Promise<void>((resolve, reject) => {
    port.child.stdin!.write(Buffer.from(bytes), (error) =>
      error ? reject(error) : resolve(),
    );
  });
}

export async function closeBrambleNativePort(portId: string): Promise<void> {
  const port = ports.get(portId);
  if (!port) return;
  port.closed = true;
  ports.delete(portId);
  try {
    port.child.stdin?.end();
    port.child.kill();
  } catch {
    // Already gone.
  }
}

export function closeAllBrambleNativePorts(): void {
  for (const port of [...ports.values()]) void closeBrambleNativePort(port.id);
}

/** Resolve a source window for a confirmation dialog without trusting renderer input. */
export function brambleNativeOwner(
  sender: Electron.WebContents,
): BrowserWindow | null {
  return BrowserWindow.fromWebContents(sender) ?? null;
}
