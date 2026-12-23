#!/usr/bin/env bun
// Stage Bramble's Firefox build (a WebExtension) into extensions/bramble,
// the directory the app's "Load Bramble" button loads. Bun replaces the old
// python3 heredoc: fetch for the GitHub API and archive, `unzip` for
// extraction, node fs for the nested-manifest hoist.
import {
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
  readdir,
} from "node:fs/promises";
import path from "node:path";

const headers = { "User-Agent": "surffish-get-bramble" };
const api =
  "https://api.github.com/repos/bramble-sh/bramble/releases?per_page=10";
const releases = (await (await fetch(api, { headers })).json()) as Array<{
  assets?: Array<{ name: string; browser_download_url: string }>;
}>;

let assetUrl: string | null = null;
for (const release of releases) {
  for (const asset of release.assets ?? []) {
    if (
      asset.name.startsWith("bramble_firefox_") &&
      asset.name.endsWith(".zip")
    ) {
      assetUrl = asset.browser_download_url;
      break;
    }
  }
  if (assetUrl) break;
}
if (!assetUrl)
  throw new Error(
    "no bramble_firefox_*.zip asset found in the newest releases",
  );

const archive = Buffer.from(
  await (await fetch(assetUrl, { headers })).arrayBuffer(),
);
const root = path.resolve("extensions");
const target = path.join(root, "bramble");
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
const temp = path.join(root, "bramble-archive.zip");
await writeFile(temp, archive);
const unzip = Bun.spawn(["/usr/bin/unzip", "-qo", temp, "-d", target], {
  stdout: "inherit",
  stderr: "inherit",
});
if ((await unzip.exited) !== 0) throw new Error("unzip failed");
await rm(temp, { force: true });

// Some archives nest the extension one directory down; hoist it so
// extensions/bramble/manifest.json exists.
async function findManifest(directory: string): Promise<string | null> {
  for (const entry of await readdir(directory)) {
    const full = path.join(directory, entry);
    if (entry === "manifest.json") return full;
    if ((await stat(full).catch(() => null))?.isDirectory()) {
      const nested = await findManifest(full);
      if (nested) return nested;
    }
  }
  return null;
}

const manifest = path.join(target, "manifest.json");
if (!(await Bun.file(manifest).exists())) {
  const nested = await findManifest(target);
  if (!nested) throw new Error("staged archive has no manifest.json");
  const staging = path.join(root, "bramble-tmp");
  await rename(path.dirname(nested), staging);
  await rm(target, { recursive: true, force: true });
  await rename(staging, target);
}

const version =
  (JSON.parse(await readFile(manifest, "utf8")) as { version?: string })
    .version ?? "?";
console.log(`Bramble ${version} staged at extensions/bramble (${assetUrl})`);
