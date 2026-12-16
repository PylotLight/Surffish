import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverBrambleHost } from "./bramble-host-discovery";
import {
  BRAMBLE_NATIVE_HOST,
  BRAMBLE_NATIVE_ORIGIN,
} from "../shared/bramble-native-messaging";

const HOST_FILE = `${BRAMBLE_NATIVE_HOST}.json`;

function writeHostManifest(directory: string, proxyPath: string): string {
  mkdirSync(directory, { recursive: true });
  const file = join(directory, HOST_FILE);
  writeFileSync(
    file,
    JSON.stringify({
      name: BRAMBLE_NATIVE_HOST,
      type: "stdio",
      path: proxyPath,
      allowed_origins: [BRAMBLE_NATIVE_ORIGIN],
    }),
  );
  return file;
}

function withTempHome(run: (home: string) => Promise<void>): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), "surffish-bramble-host-"));
  return run(home).finally(() =>
    rmSync(home, { recursive: true, force: true }),
  );
}

test("standard browser support folders win without using the home fallback", async () => {
  await withTempHome(async (home) => {
    const proxy = join(home, "proxy");
    writeFileSync(proxy, "#!/bin/sh\n");
    const standard = join(
      home,
      "Library",
      "Application Support",
      "Google",
      "Chrome",
      "NativeMessagingHosts",
    );
    writeHostManifest(standard, proxy);
    // A different manifest exists in a fallback folder; the standard folder is preferred.
    const fallbackProxy = join(home, "other-proxy");
    writeFileSync(fallbackProxy, "#!/bin/sh\n");
    writeHostManifest(
      join(home, "Portable", "NativeMessagingHosts"),
      fallbackProxy,
    );

    expect(
      await discoverBrambleHost({
        hostFile: HOST_FILE,
        home,
        platform: "darwin",
        manifestDirectories: [standard],
        registryPaths: [],
        bundledPaths: [],
      }),
    ).toEqual({ path: proxy });
  });
});

test("falls back to a bounded home scan for a nonstandard browser install", async () => {
  await withTempHome(async (home) => {
    const proxy = join(home, "proxy");
    writeFileSync(proxy, "#!/bin/sh\n");
    writeHostManifest(join(home, "Portable", "NativeMessagingHosts"), proxy);

    expect(
      await discoverBrambleHost({
        hostFile: HOST_FILE,
        home,
        platform: "linux",
        manifestDirectories: [],
        registryPaths: [],
        bundledPaths: [],
      }),
    ).toEqual({ path: proxy });
  });
});

test("macOS home fallback skips privacy-protected folders and uses the bundled proxy", async () => {
  await withTempHome(async (home) => {
    const proxy = join(home, "desktop-proxy");
    writeFileSync(proxy, "#!/bin/sh\n");
    for (const folder of ["Desktop", "Documents", "Downloads", "Library"])
      writeHostManifest(join(home, folder, "NativeMessagingHosts"), proxy);
    const bundled = join(home, "Applications", "Bramble.app", "bramble-proxy");
    mkdirSync(join(home, "Applications", "Bramble.app"), { recursive: true });
    writeFileSync(bundled, "#!/bin/sh\n");

    expect(
      await discoverBrambleHost({
        hostFile: HOST_FILE,
        home,
        platform: "darwin",
        manifestDirectories: [],
        registryPaths: [],
        bundledPaths: [bundled],
      }),
    ).toEqual({ path: bundled });
  });
});

test("ignores manifests whose proxy is missing and skips invalid files", async () => {
  await withTempHome(async (home) => {
    const standard = join(home, "Browser", "NativeMessagingHosts");
    mkdirSync(standard, { recursive: true });
    writeFileSync(join(standard, HOST_FILE), "{not json");
    writeHostManifest(standard, join(home, "missing-proxy"));
    const bundled = join(home, "bundled-proxy");
    writeFileSync(bundled, "#!/bin/sh\n");

    expect(
      await discoverBrambleHost({
        hostFile: HOST_FILE,
        home,
        platform: "linux",
        manifestDirectories: [standard],
        registryPaths: [],
        bundledPaths: [bundled],
      }),
    ).toEqual({ path: bundled });
  });
});
