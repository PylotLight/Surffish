#!/usr/bin/env bun
/**
 * Build, sign and zip the Blood-native Surffish.app for Apple silicon macOS.
 *
 *   bun scripts/dist-mac-blood.ts [--version X.Y.Z[-prerelease]]
 *
 * Outputs:
 *   release/mac-arm64/Surffish.app
 *   release/Surffish-<version>-mac-arm64.zip
 *   release/mac-arm64/Surffish-<uuid>.map + release/builds.jsonl
 *   (build ledger mapping each shipped binary's UUID to its linker map, so
 *   Apple crash reports for that build symbolicate exactly)
 *
 * Signing:
 *   Defaults to "Fish Apps Release Signing" (matching release.yml for a stable
 *   designated requirement across updates; self-signed certs carry no Apple
 *   TeamIdentifier, so macOS login Keychain still partitions by per-build
 *   cdhash and Bramble Touch ID uses an app-owned 0600 secret file instead).
 *   Set SURFFISH_SIGN_IDENTITY to override, FISHKIT_SIGN_KEYCHAIN for an
 *   explicit CI keychain, or SURFFISH_ADHOC_SIGN=1 for unsigned/ad-hoc CI
 *   packaging checks.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fishkitDir = join(root, "poc", "fishkit");
const releaseDir = join(root, "release");
const DEFAULT_IDENTITY = "Fish Apps Release Signing";

const log = (message: string): void =>
  console.log(`\x1b[36m[dist:mac]\x1b[0m ${message}`);

function fail(message: string): never {
  console.error(`\x1b[31m[dist:mac] error:\x1b[0m ${message}`);
  process.exit(1);
}

function run(
  cmd: string,
  args: string[],
  opts: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    capture?: boolean;
  } = {},
): string {
  const result = spawnSync(cmd, args, {
    cwd: opts.cwd ?? root,
    env: opts.env ?? process.env,
    stdio: opts.capture ? ["inherit", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const detail = opts.capture
      ? (result.stderr || result.stdout || "").trim()
      : "";
    fail(
      `${cmd} ${args.join(" ")} exited ${result.status ?? result.signal}${detail ? `: ${detail}` : ""}`,
    );
  }
  return (result.stdout ?? "").trim();
}

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx < 0 ? undefined : process.argv[idx + 1];
}

if (process.platform !== "darwin" || process.arch !== "arm64") {
  fail("dist:mac must run on an Apple-silicon Mac (darwin-arm64)");
}

const packageVersion = (
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    version?: string;
  }
).version;
const version = (argValue("--version") ?? packageVersion ?? "").trim();
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  fail(`invalid version '${version}'`);
}

const adhoc = process.env.SURFFISH_ADHOC_SIGN === "1";
const identity = adhoc
  ? "-"
  : process.env.SURFFISH_SIGN_IDENTITY?.trim() || DEFAULT_IDENTITY;
const keychain = process.env.FISHKIT_SIGN_KEYCHAIN?.trim() || "";

if (identity !== "-") {
  const findArgs = ["find-identity", "-v", "-p", "codesigning"];
  if (keychain) findArgs.push(keychain);
  const identities = run("security", findArgs, { capture: true });
  if (!identities.includes(`"${identity}"`)) {
    fail(
      `signing identity "${identity}" not found in keychain${keychain ? ` (${keychain})` : ""}. Install the certificate or pass SURFFISH_ADHOC_SIGN=1 for an ad-hoc local build.`,
    );
  }
}

log(
  `building Blood Surffish v${version} (signing: ${identity === "-" ? "ad-hoc" : identity})`,
);
run("bash", ["poc/fishkit/lab.sh", "bootstrap"]);

const buildEnv: NodeJS.ProcessEnv = {
  ...process.env,
  FISHKIT_APP_VERSION: version,
  FISHKIT_SIGN_IDENTITY: identity,
};
if (keychain) buildEnv.FISHKIT_SIGN_KEYCHAIN = keychain;

run("bash", ["poc/fishkit/lab.sh", "window"], { env: buildEnv });

const builtApp = join(fishkitDir, "out", "Surffish.app");
if (!existsSync(builtApp)) {
  fail(`expected ${builtApp} after lab.sh window`);
}

// Verify architecture, bundle metadata and code signature before archiving.
const exe = join(builtApp, "Contents", "MacOS", "Surffish");
const archs = run("lipo", ["-archs", exe], { capture: true });
if (archs !== "arm64") {
  fail(`expected arm64 binary, got '${archs}'`);
}
const infoJson = run(
  "plutil",
  ["-convert", "json", "-o", "-", join(builtApp, "Contents", "Info.plist")],
  { capture: true },
);
const info = JSON.parse(infoJson) as Record<string, unknown>;
if (info.CFBundleIdentifier !== "com.pylotlight.surffish") {
  fail(
    `expected CFBundleIdentifier com.pylotlight.surffish, got '${String(info.CFBundleIdentifier)}'`,
  );
}
if (info.CFBundleShortVersionString !== version) {
  fail(
    `expected CFBundleShortVersionString ${version}, got '${String(info.CFBundleShortVersionString)}'`,
  );
}
run("codesign", ["--verify", "--strict", "--verbose=2", builtApp]);

// Stage unpacked app in release/mac-arm64/Surffish.app and archive with ditto.
const stagedDir = join(releaseDir, "mac-arm64");
const stagedApp = join(stagedDir, "Surffish.app");
const zipName = `Surffish-${version}-mac-arm64.zip`;
const zipPath = join(releaseDir, zipName);

mkdirSync(stagedDir, { recursive: true });
rmSync(stagedApp, { recursive: true, force: true });
rmSync(zipPath, { force: true });

run("ditto", [builtApp, stagedApp]);
run("ditto", ["-c", "-k", "--norsrc", "--keepParent", stagedApp, zipPath]);
run("unzip", ["-tq", zipPath]);

// Build ledger: keep this binary's linker map and record its UUID next to
// the staged app so any Apple crash report (.ips) for this build can be
// symbolicated exactly — the shipped binary carries only public symbols.
// release/ is gitignored; the ledger and maps stay local.
const uuidLine = run("otool", ["-l", exe], { capture: true })
  .split("\n")
  .find((line) => line.trim().startsWith("uuid "));
const uuid = (uuidLine?.trim().split(/\s+/)[1] ?? "").toLowerCase();
const mapSrc = join(fishkitDir, "out", "Surffish.map");
const mapRel = uuid.length > 0 ? `mac-arm64/Surffish-${uuid}.map` : null;
if (mapRel && existsSync(mapSrc))
  copyFileSync(mapSrc, join(releaseDir, mapRel));
if (uuid.length > 0) {
  appendFileSync(
    join(releaseDir, "builds.jsonl"),
    `${JSON.stringify({
      date: new Date().toISOString(),
      version,
      uuid,
      zip: zipName,
      map: mapRel,
    })}\n`,
  );
  log(`build ledger: release/builds.jsonl (+${uuid})`);
}

const sizeMb = (statSync(zipPath).size / (1024 * 1024)).toFixed(2);
log(`ready: release/${zipName} (${sizeMb} MB)`);
