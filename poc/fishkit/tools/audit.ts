// Check local build inputs and application contents, with explicit trust boundaries.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const ROOT = new URL("..", import.meta.url).pathname;
export const OUT = path.join(ROOT, "out");
const REVISION = "c3b7430d145ebedb7248e0b92a86780d14c8c211";
const COMPILER =
  "b08e3888f5d24aa9f7974c3585361fc6866b51a3793bbb1fc89dbab342969eef";
const SHADERS =
  "8072e48672fa21cac4a60ae44a29665785b2779bbbf51b1897da8b0e3a3d6e9e";
const SYSTEM = ["/usr/lib/", "/System/Library/"];
const APPLE_DEVELOPER =
  /^(?:\/Library\/Developer\/CommandLineTools\/|\/Applications\/Xcode[^/]*\.app\/Contents\/Developer\/)/;
const RUST =
  /rust_eh_personality|__rust_(alloc|dealloc|realloc)|_RN[vst]|rust_begin_unwind|\.rlib\b/;
const PROJECT_SUFFIXES = [".rs", ".rlib", ".a", ".o", ".dylib"];

export function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export function digest(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function run(program: string, ...args: string[]): string {
  return execFileSync(program, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
}

function isDirectory(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isSymlink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

// Link-map entries are repo-relative (.blood/…) or absolute user-cache
// paths (0.0.28 workspace store); resolve both against the window package.
function objectPath(object: string): string {
  return path.isAbsolute(object) ? object : path.join(ROOT, "window", object);
}

/** Relative paths of every entry under root, like Path.rglob("*"). */
function walk(root: string): string[] {
  const entries: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      entries.push(path.relative(root, full));
      if (
        entry.isDirectory() &&
        entry.name !== "out" &&
        entry.name !== ".blood"
      ) {
        visit(full);
      }
    }
  };
  visit(root);
  return entries;
}

function packages(): Record<string, string> {
  const hashes: Record<string, string> = {};
  const lock = readFileSync(path.join(ROOT, "package.lock"), "utf8");
  for (const block of lock.matchAll(/LockedDep \{([^}]+)\}/g)) {
    const fields: Record<string, string> = {};
    for (const field of block[1]!.matchAll(/(\w+): "([^"]+)"/g)) {
      fields[field[1]!] = field[2]!;
    }
    check(
      fields["commit"] === REVISION &&
        fields["url"] === "https://github.com/anomalyco/blood.git",
      `Unreviewed dependency: ${fields["name"]}`,
    );
    const key = (fields["hash"] ?? "").replace(/^blake3:/, "");
    check(
      /^[0-9a-f]{64}$/.test(key) && !(fields["name"]! in hashes),
      "Invalid workspace lock",
    );
    // Blood 0.0.28 keeps locked packages in the user cache, keyed by the
    // lock hash; `blood pkg info --json` reports the resolved root.
    const info = JSON.parse(
      execFileSync(
        path.join(OUT, "blood", "blood"),
        ["pkg", "info", fields["name"]!, "--json"],
        { cwd: ROOT, encoding: "utf8" },
      ),
    ) as { cache_path?: string };
    const folder = info.cache_path ?? "";
    check(
      folder.endsWith(`${path.sep}${key}`) && isDirectory(folder),
      `Missing ${fields["name"]}; run lab.sh bootstrap first`,
    );
    hashes[fields["name"]!] = key;
    const manifest = readFileSync(path.join(folder, "package.blood"), "utf8");
    if (fields["name"] === "ui") {
      check(
        digest(path.join(folder, "mac", "shaders.metallib")) === SHADERS,
        "Unreviewed Metal library",
      );
      const native = manifest.match(/macos: Link \{([^}]+)\}/);
      check(
        native !== null &&
          native[1]!.includes(
            'c_sources: ["linux/wayland_stubs.c", "mac/shell_mac.m", "mac/metal_mac.m", "mac/a11y_mac.m"]',
          ),
        "Unexpected macOS host sources",
      );
    } else {
      check(
        !manifest.includes("macos: Link") && !manifest.includes("common: Link"),
        `Additional native package: ${fields["name"]}`,
      );
    }
  }
  const expected = [
    "abi",
    "color",
    "gpu",
    "motion",
    "ui",
    "ui.authority",
    "ui.doc",
    "ui.handoff",
    "ui.render_plan",
    "ui.tokens",
    "verify",
  ];
  check(
    Object.keys(hashes).length === expected.length &&
      expected.every((name) => name in hashes),
    "Dependency inventory changed",
  );
  return hashes;
}

interface LinkInputs {
  swift: string[];
  blood: string[];
  native: Record<string, string>;
}

const SWIFT_SOURCES = [
  "Model",
  "Policy",
  "Chrome",
  "SiteIcon",
  "Perf",
  "Session",
  "History",
  "Downloads",
  "ExtensionHost",
  "Settings",
  "main",
];
const NATIVE_MARKERS = [
  "_fish_attach",
  "_blood_mac_nswindow",
  "_blood_linux_layer_active",
  "_ui_metal_create",
  "_ui_mac_a11y_create",
  "_FishHostID",
  "_FishBrambleChannel",
];

function linkInputs(target: string): LinkInputs {
  const text = readFileSync(path.join(OUT, `${target}.map`), "utf8");
  const objects = [
    ...text.split("# Sections:")[0]!.matchAll(/^\[\s*\d+\] (.+)$/gm),
  ].map((match) => match[1]!);
  check(
    objects.length > 0 && text.includes("# Arch: arm64"),
    `${target}: missing arm64 map`,
  );
  const swift = new Set(
    target === "FishStatus"
      ? ["Model", "Policy", "Settings", "main"]
      : SWIFT_SOURCES,
  );
  const found = new Set<string>();
  const blood: string[] = [];
  const native: Record<string, string> = {};
  for (const object of objects) {
    if (object === "linker synthesized") continue;
    if (
      APPLE_DEVELOPER.test(object) &&
      (object.endsWith(".tbd") || object.includes("/libclang_rt.osx.a("))
    ) {
      continue;
    }
    if (
      target === "Surffish" &&
      /(^|\/)k2-objects\/c[0-9a-f]{64}\.o$/.test(object)
    ) {
      const symbols = run("nm", "-gU", objectPath(object));
      const markers = NATIVE_MARKERS.filter((name) =>
        symbols.includes(` T ${name}\n`),
      );
      check(
        markers.length === 1 && !(markers[0]! in native) && !RUST.test(symbols),
        `Unrecognized native object: ${object}`,
      );
      native[markers[0]!] = object;
      continue;
    }
    if (target !== "Surffish" && object === "out/ShieldRules.o") {
      const symbols = run("nm", "-gU", path.join(ROOT, "out", "ShieldRules.o"));
      check(
        symbols.includes(" T _FishHostID\n") && !RUST.test(symbols),
        `Unrecognized shield object: ${object}`,
      );
      native["_FishHostID"] = object;
      continue;
    }
    if (target === "FishKitLab" && object === "out/ShieldRules-blood.o") {
      // The Blood-backed shield variant carries the same native markers;
      // its fish_* references resolve from libfishcore.a below.
      const symbols = run(
        "nm",
        "-gU",
        path.join(ROOT, "out", "ShieldRules-blood.o"),
      );
      check(
        symbols.includes(" T _FishHostID\n") && !RUST.test(symbols),
        `Unrecognized shield object: ${object}`,
      );
      native["_FishHostID"] = object;
      continue;
    }
    if (target !== "Surffish" && object === "out/BrambleKeys.o") {
      const symbols = run("nm", "-gU", path.join(ROOT, "out", "BrambleKeys.o"));
      check(
        symbols.includes(" T _FishBrambleChannel\n") && !RUST.test(symbols),
        `Unrecognized Bramble key object: ${object}`,
      );
      native["_FishBrambleChannel"] = object;
      continue;
    }
    if (
      target === "Surffish" &&
      /(^|\/)(?:k2-objects|objs)\/o[0-9a-f]{64}\.o$/.test(object)
    ) {
      check(isFile(objectPath(object)), `Missing Blood input: ${object}`);
      blood.push(object);
      continue;
    }
    if (/libblood_std-[0-9a-f]{64}\.a\([A-Za-z0-9_.+-]+\.o\)$/.test(object)) {
      // Blood 0.0.28 links the shared toolchain std archive; its members
      // are Blood objects like any other.
      blood.push(object);
      continue;
    }
    if (
      target === "FishKitLab" &&
      /^out\/libfishcore\.a\(o[0-9a-f]+\.o\)$/.test(object)
    ) {
      blood.push(object);
      continue;
    }
    const name = path.basename(object).match(/^(.+)-\d+\.o$/);
    if (
      target !== "Surffish" &&
      name &&
      swift.has(name[1]!) &&
      object.includes("/TemporaryDirectory.")
    ) {
      found.add(name[1]!);
      continue;
    }
    throw new Error(`${target}: unrecognized link input ${object}`);
  }
  check(
    target === "Surffish" ||
      (found.size === swift.size &&
        [...swift].every((source) => found.has(source))),
    `${target}: stale Swift source list`,
  );
  check(
    target !== "Surffish" ||
      (Object.keys(native).length === NATIVE_MARKERS.length &&
        NATIVE_MARKERS.every((marker) => marker in native)),
    "Incomplete native host",
  );
  check(
    blood.length > 0 ===
      (target !== "FishKitControl" && target !== "FishStatus"),
    `${target}: unexpected Blood linkage`,
  );
  return { swift: [...found].sort(), blood, native };
}

interface BundleAudit {
  sha256: string;
  libraries: string[];
  objects: LinkInputs;
}

function bundle(target: string): BundleAudit {
  const app = path.join(OUT, `${target}.app`);
  const contents = path.join(app, "Contents");
  const exe = path.join(contents, "MacOS", target);
  const resources = path.join(contents, "Resources");
  const files = new Set([
    "Info.plist",
    "_CodeSignature/CodeResources",
    `MacOS/${target}`,
  ]);
  const labHost = target !== "FishStatus" && target !== "Surffish";
  if (labHost) {
    files.add("Resources/page.html");
    const fixture = path.join(ROOT, "fixtures", "test-ext");
    for (const entry of walk(fixture)) {
      if (isFile(path.join(fixture, entry)))
        files.add(`Resources/test-ext/${entry}`);
    }
  }
  if (target !== "FishStatus") {
    files.add("Resources/newtab.html");
    files.add("Resources/tranquil-mountain-lake.webp");
    files.add("Resources/forest-lake.webp");
    files.add("Resources/bramble_unlock.js");
    files.add("Resources/bramble_touch_id.js");
    files.add("Resources/adblock-v1.json");
    check(
      digest(path.join(resources, "newtab.html")) ===
        digest(path.join(ROOT, "resources", "newtab.html")),
      "Wrong newtab.html",
    );
    check(
      digest(path.join(resources, "bramble_unlock.js")) ===
        digest(path.join(ROOT, "resources", "bramble_unlock.js")),
      "Wrong bramble_unlock.js",
    );
    check(
      digest(path.join(resources, "bramble_touch_id.js")) ===
        digest(path.join(ROOT, "resources", "bramble_touch_id.js")),
      "Wrong bramble_touch_id.js",
    );
    check(
      digest(path.join(resources, "adblock-v1.json")) ===
        digest(path.join(ROOT, "resources", "adblock-v1.json")),
      "Wrong adblock-v1.json",
    );
  }
  if (target === "Surffish") {
    files.add("Resources/Surffish.icns");
  }
  if (target !== "FishKitControl" && target !== "FishStatus") {
    for (const name of [
      "LICENSE",
      "THIRD-PARTY-NOTICES.md",
      "UNICODE-LICENSE.txt",
    ]) {
      files.add(`Resources/Blood/${name}`);
      check(
        digest(path.join(resources, "Blood", name)) ===
          digest(path.join(OUT, "blood", name)),
        `Wrong ${name}`,
      );
    }
  }
  const entries = walk(app);
  check(
    !entries.some((entry) => isSymlink(path.join(app, entry))),
    `${target}: bundle symlink`,
  );
  const shipped = new Set(
    entries.filter((entry) => isFile(path.join(app, entry))),
  );
  const expectedFiles = new Set([...files].map((file) => `Contents/${file}`));
  check(
    shipped.size === expectedFiles.size &&
      [...expectedFiles].every((file) => shipped.has(file)),
    `${target}: unexpected bundle contents`,
  );
  if (labHost) {
    check(
      digest(path.join(resources, "page.html")) ===
        digest(path.join(ROOT, "fixtures", "page.html")),
      "Stale HTML fixture",
    );
    const fixture = path.join(ROOT, "fixtures", "test-ext");
    for (const entry of walk(fixture)) {
      if (!isFile(path.join(fixture, entry))) continue;
      check(
        digest(path.join(resources, "test-ext", entry)) ===
          digest(path.join(fixture, entry)),
        "Stale extension fixture",
      );
    }
  }
  const info = JSON.parse(
    run(
      "plutil",
      "-convert",
      "json",
      "-o",
      "-",
      path.join(contents, "Info.plist"),
    ),
  ) as Record<string, unknown>;
  const expectedBundleId =
    target === "Surffish"
      ? "com.pylotlight.surffish.dev"
      : `com.pylotlight.fishkit.${target}`;
  check(
    info["CFBundleIdentifier"] === expectedBundleId &&
      info["CFBundleExecutable"] === target,
    `${target}: wrong identity`,
  );
  run("codesign", "--verify", "--strict", app);
  check(
    run("lipo", "-archs", exe).trim() === "arm64",
    `${target}: unexpected architecture`,
  );
  const otoolLines = run("otool", "-L", exe).split("\n");
  if (otoolLines[otoolLines.length - 1] === "") otoolLines.pop();
  const libraries = otoolLines
    .slice(1)
    .map((line) => line.trim().split(" (compatibility")[0]!);
  check(
    libraries.every((lib) => SYSTEM.some((prefix) => lib.startsWith(prefix))),
    `${target}: non-system dynamic dependency`,
  );
  check(
    libraries.some((lib) => lib.includes("/WebKit.framework/")) ===
      (target !== "FishStatus"),
    `${target}: wrong WebKit dependency`,
  );
  const symbols = run("nm", exe);
  check(!RUST.test(symbols), `${target}: Rust symbol detected`);
  check(
    symbols.includes(" _fish_step\n") === (target === "FishKitLab"),
    `${target}: wrong reducer`,
  );
  if (target === "Surffish") {
    for (const symbol of [
      "_blood_mac_nswindow",
      "_blood_ui_post_event",
      "_fish_attach",
      "_fish_detach",
      "_fish_sync_tabs",
      "_fish_navigate",
      "_blood_ui_set_glass",
    ]) {
      check(
        symbols.includes(` ${symbol}\n`),
        `Missing native integration: ${symbol}`,
      );
    }
  }
  const inventory = linkInputs(target);
  console.log(
    `${target}: signed arm64, ${libraries.length} system libraries, ${inventory.blood.length} Blood objects`,
  );
  return { sha256: digest(exe), libraries, objects: inventory };
}

interface AuditReport {
  compiler: string;
  shader: string;
  revision: string;
  packages: Record<string, string>;
  archive: string;
  targets: Record<string, BundleAudit>;
}

function main(): void {
  check(
    digest(path.join(OUT, "blood", "blood")) === COMPILER,
    "Unreviewed Blood executable",
  );
  // walk() prunes out/ and .blood/, matching the Python tool's parts skip.
  for (const entry of walk(ROOT)) {
    check(
      !["Cargo.toml", "Cargo.lock"].includes(path.basename(entry)) &&
        !PROJECT_SUFFIXES.includes(path.extname(entry)),
      `Unexpected project input: ${path.join(ROOT, entry)}`,
    );
  }
  const locked = packages();
  const archive = digest(path.join(OUT, "libfishcore.a"));
  const targets: Record<string, BundleAudit> = {};
  for (const name of [
    "FishKitControl",
    "FishKitLab",
    "Surffish",
    "FishStatus",
  ]) {
    targets[name] = bundle(name);
  }
  const report: AuditReport = {
    compiler: COMPILER,
    shader: SHADERS,
    revision: REVISION,
    packages: locked,
    archive,
    targets,
  };
  writeFileSync(
    path.join(OUT, "audit.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    "Inventory passed. Trust boundary: Apple SDK, pinned Blood compiler/runtime and bundled shaders.",
  );
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(
      `FishKit audit failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
