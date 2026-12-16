/**
 * Finds Bramble's native-messaging host manifest without blocking the main process on disk or
 * macOS privacy prompts. All filesystem calls are async so a folder waiting on a TCC decision
 * cannot freeze the browser UI while Bramble connects to the desktop app.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  parseBrambleNativeHostManifest,
  type BrambleNativeHostManifest,
} from "../shared/bramble-native-messaging";

const MAX_HOME_SCAN_DIRECTORIES = 6000;
const MAX_HOME_SCAN_DEPTH = 6;

// On macOS these top-level folders are privacy-protected: listing one triggers a TCC consent
// prompt (or waits on sandboxd). Native host manifests never live there, and known browser
// support folders are checked explicitly before the fallback home scan anyway.
const MACOS_PROTECTED_HOME_DIRECTORIES = new Set([
  "Desktop",
  "Documents",
  "Downloads",
  "Movies",
  "Music",
  "Pictures",
  "Public",
  "Library",
]);

export interface DiscoverBrambleHostOptions {
  /** Native host manifest filename, e.g. app.bramble.desktop.json. */
  hostFile: string;
  /** Overrides the user's home directory for the fallback scan (tests). */
  home: string;
  platform: NodeJS.Platform;
  /** Browser support directories that normally hold the host manifest. */
  manifestDirectories: readonly string[];
  /** Manifest paths found in the Windows registry. */
  registryPaths: readonly string[];
  /** Proxy binaries in Bramble's standard install locations. */
  bundledPaths: readonly string[];
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Read and validate one native-host manifest. */
async function readHostManifest(
  file: string,
): Promise<BrambleNativeHostManifest | null> {
  if (!isAbsolute(file)) return null;
  try {
    const manifest = parseBrambleNativeHostManifest(
      JSON.parse(await readFile(file, "utf8")),
    );
    if (!manifest || !isAbsolute(manifest.path)) return null;
    if (!(await isFile(manifest.path))) return null;
    return manifest;
  } catch {
    // Another browser's stale or half-written manifest must not stop the search.
    return null;
  }
}

/** Bounded fallback scan for browsers installed outside the standard support folders. */
async function findHostFilesInHome(
  options: DiscoverBrambleHostOptions,
): Promise<string[]> {
  const found: string[] = [];
  const queue: Array<{ path: string; depth: number }> = [
    { path: options.home, depth: 0 },
  ];
  let visited = 0;
  while (queue.length > 0 && visited < MAX_HOME_SCAN_DIRECTORIES) {
    const current = queue.shift()!;
    visited++;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(current.path, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (
        entry.name === options.hostFile &&
        current.path.endsWith("NativeMessagingHosts")
      )
        found.push(join(current.path, entry.name));
      else if (
        entry.isDirectory() &&
        current.depth < MAX_HOME_SCAN_DEPTH &&
        !entry.name.startsWith(".") &&
        entry.name !== "node_modules" &&
        entry.name !== "Cache" &&
        entry.name !== "Caches" &&
        !(
          options.platform === "darwin" &&
          current.depth === 0 &&
          MACOS_PROTECTED_HOME_DIRECTORIES.has(entry.name)
        )
      )
        queue.push({
          path: join(current.path, entry.name),
          depth: current.depth + 1,
        });
    }
  }
  return found;
}

export async function discoverBrambleHost(
  options: DiscoverBrambleHostOptions,
): Promise<BrambleNativeHostManifest | null> {
  // Standard browser folders first: the desktop app writes the manifest there for every browser
  // it recognises, so the home scan is skipped entirely on normal installs.
  for (const file of [
    ...options.manifestDirectories.map((directory) =>
      join(directory, options.hostFile),
    ),
    ...options.registryPaths,
  ]) {
    const manifest = await readHostManifest(file);
    if (manifest) return manifest;
  }
  for (const file of await findHostFilesInHome(options)) {
    const manifest = await readHostManifest(file);
    if (manifest) return manifest;
  }
  for (const path of options.bundledPaths) {
    if (await isFile(path)) return { path };
  }
  return null;
}
