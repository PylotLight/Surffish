// Build a fixture XPI, serve an AMO v5 feed and package over loopback, and run
// the headless extension update probe against a temp support directory.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const probe = path.join(ROOT, "out", "check-extension-updates");

function manifest(name: string, version: string, guid: string): string {
  return JSON.stringify(
    {
      manifest_version: 3,
      name,
      version,
      browser_specific_settings: { gecko: { id: guid } },
      permissions: ["storage"],
      action: { default_popup: "popup.html" },
    },
    null,
    2,
  );
}

function writeExtension(
  dir: string,
  name: string,
  version: string,
  guid: string,
): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "manifest.json"), manifest(name, version, guid));
  writeFileSync(
    path.join(dir, "popup.html"),
    `<!doctype html><title>${name}</title><p>${name} ${version}</p>`,
  );
}

function buildXpi(
  dir: string,
  name: string,
  version: string,
  guid: string,
): string {
  const src = path.join(dir, "xpi-src");
  writeExtension(src, name, version, guid);
  const xpi = path.join(dir, `${name.toLowerCase()}-${version}.xpi`);
  const zip = Bun.spawnSync(["zip", "-qr", xpi, "."], { cwd: src });
  if (zip.exitCode !== 0) {
    throw new Error(`zip failed: ${zip.stderr.toString()}`);
  }
  return xpi;
}

async function runProbe(args: string[], timeoutSeconds: number): Promise<void> {
  const child = spawn(probe, args, { stdio: "inherit" });
  const timedOut = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), timeoutSeconds * 1000);
    child.once("close", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  if (timedOut) {
    child.kill();
    throw new Error(
      `timed out after ${timeoutSeconds}s: ${probe} ${args.join(" ")}`,
    );
  }
  if (child.exitCode !== 0) {
    throw new Error(
      `${probe} ${args.join(" ")} exited with ${child.exitCode ?? child.signalCode}`,
    );
  }
}

async function main(): Promise<void> {
  const work = mkdtempSync(path.join(os.tmpdir(), "surffish-ext-updates-"));
  const support = path.join(work, "support");
  writeExtension(
    path.join(support, "Extensions", "bramble"),
    "Bramble",
    "1.48.1",
    "firefox@bramble.app",
  );
  writeExtension(
    path.join(support, "Extensions", "other"),
    "Other",
    "1.0.0",
    "other@example.com",
  );
  writeExtension(
    path.join(support, "Extensions", "third"),
    "Third",
    "1.0.0",
    "third@example.com",
  );
  const xpiPath = buildXpi(work, "Bramble", "1.49.0", "firefox@bramble.app");
  const xpi = readFileSync(xpiPath);
  const sha = createHash("sha256").update(xpi).digest("hex");
  const thirdXpiPath = buildXpi(work, "Third", "2.0.0", "third@example.com");
  const thirdXpi = readFileSync(thirdXpiPath);
  const thirdSha = createHash("sha256").update(thirdXpi).digest("hex");

  let origin = "";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/api/v5/addons/addon/firefox@bramble.app/") {
        return Response.json({
          current_version: {
            version: "1.49.0",
            file: {
              url: `${origin}/downloads/bramble-1.49.0.xpi`,
              hash: `sha256:${sha}`,
            },
          },
        });
      }
      if (url.pathname === "/api/v5/addons/addon/other@example.com/") {
        return Response.json({ error: "boom" }, { status: 500 });
      }
      if (url.pathname === "/api/v5/addons/addon/third@example.com/") {
        return Response.json({
          current_version: {
            version: "2.0.0",
            file: {
              url: `${origin}/downloads/third-2.0.0.xpi`,
              hash: `sha256:${thirdSha}`,
            },
          },
        });
      }
      if (url.pathname === "/downloads/bramble-1.49.0.xpi") {
        return new Response(xpi, {
          headers: { "content-type": "application/octet-stream" },
        });
      }
      if (url.pathname === "/downloads/third-2.0.0.xpi") {
        return new Response(thirdXpi, {
          headers: { "content-type": "application/octet-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  origin = `http://127.0.0.1:${server.port}`;
  const apiBase = `${origin}/api/v5/addons/addon/`;
  try {
    await runProbe([apiBase, sha, thirdSha, support], 120);
  } finally {
    server.stop(true);
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
