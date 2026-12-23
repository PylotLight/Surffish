// Stage pinned local WebExtension fixtures for FishKit F5.
//
// Bramble reuses the NSH staging directory when present. uBlock Origin Lite is
// downloaded from its published Safari build because WebKit is the target host.
// Artifacts stay under ignored out/; only this script and its pins are tracked.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = path.join(ROOT, "out", "extensions");
const UBLOCK_TAG = "2026.1223.54";
const UBLOCK_URL =
  "https://github.com/uBlockOrigin/uBOL-home/releases/download/" +
  `${UBLOCK_TAG}/uBOLite_${UBLOCK_TAG}.safari.zip`;
const UBLOCK_SHA256 =
  "53a276b05d2e1201ba235427c2ebbf4a0b55f6c15e63b390407fe751a00a075f";
// F16: the store IDs NSH keys installs on (`amo:{guid}`, firefox_store.rs).
// Bramble's is its manifest's gecko id; uBOLite ships as a Safari build
// without one, so its addon-store guid is pinned here instead.
const BRAMBLE_STORE_ID = "firefox@bramble.app";
const UBLOCK_STORE_ID = "uBOLiteRedux@raymondhill.net";

type Manifest = Record<string, unknown>;

function digest(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function manifest(directory: string): Manifest {
  const file = path.join(directory, "manifest.json");
  if (!isFile(file)) throw new Error(`missing manifest: ${file}`);
  return JSON.parse(readFileSync(file, "utf8")) as Manifest;
}

async function stageUblock(): Promise<string> {
  const target = path.join(OUT, "uBOLite");
  const archive = path.join(OUT, `uBOLite_${UBLOCK_TAG}.safari.zip`);
  if (!isFile(archive) || digest(archive) !== UBLOCK_SHA256) {
    const response = await fetch(UBLOCK_URL, {
      headers: { "User-Agent": "fishkit-probe" },
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) {
      throw new Error(
        `uBOLite download failed: ${response.status} ${response.statusText}`,
      );
    }
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  }
  if (!existsSync(target)) {
    execFileSync("unzip", ["-oq", archive, "-d", target]);
  }
  return target;
}

function displayName(directory: string, value: unknown): string {
  if (typeof value !== "string") return "";
  if (!value.startsWith("__MSG_") || !value.endsWith("__")) return value;
  const key = value.slice(6, -2);
  const file = path.join(directory, "_locales", "en", "messages.json");
  if (!isFile(file)) return value;
  const messages = JSON.parse(readFileSync(file, "utf8")) as Record<
    string,
    unknown
  >;
  const entry = messages[key];
  if (entry !== null && typeof entry === "object") {
    const message = (entry as Record<string, unknown>)["message"];
    if (typeof message === "string") return message;
  }
  return value;
}

/** json.dumps(value, indent=2): two-space indent and ensure-ascii escaping. */
function pyJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(
    /[\u0080-\uffff]/g,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const inventory: Record<string, Record<string, unknown>> = {};

  const bramble = path.join(ROOT, "..", "nsh", "extensions", "bramble");
  const brambleManifest = path.join(bramble, "manifest.json");
  if (!isFile(brambleManifest)) {
    execFileSync("bun", ["get-bramble.ts"], {
      cwd: path.join(ROOT, "..", "nsh"),
      stdio: "inherit",
    });
  }
  if (isFile(brambleManifest)) {
    const b = manifest(bramble);
    const gecko = b["browser_specific_settings"] as
      Record<string, unknown> | undefined;
    const id = (gecko?.["gecko"] as Record<string, unknown> | undefined)?.[
      "id"
    ];
    if (id !== BRAMBLE_STORE_ID) {
      throw new Error(
        `bramble gecko id is ${JSON.stringify(id)}, expected ${BRAMBLE_STORE_ID}`,
      );
    }
    inventory["bramble"] = {
      path: path.relative(path.join(ROOT, ".."), bramble),
      name: displayName(bramble, b["name"]),
      version: b["version"],
      manifest_version: b["manifest_version"],
      id: BRAMBLE_STORE_ID,
      sha256: digest(brambleManifest),
    };
  }

  const ublock = await stageUblock();
  const u = manifest(ublock);
  inventory["uBOLite"] = {
    path: path.relative(ROOT, ublock),
    name: displayName(ublock, u["name"]),
    version: u["version"],
    manifest_version: u["manifest_version"],
    id: UBLOCK_STORE_ID,
    source: UBLOCK_URL,
    sha256: digest(path.join(ublock, "manifest.json")),
  };

  const text = `${pyJson(inventory)}\n`;
  writeFileSync(path.join(OUT, "inventory.json"), text);
  console.log(pyJson(inventory));
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
