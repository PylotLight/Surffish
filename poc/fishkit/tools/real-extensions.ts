// Stage pinned F5 fixtures, boot loopback pages, classify both extensions.
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const probe = path.join(ROOT, "out", "check-real-extensions");

async function fixtureUrl(server: ChildProcess): Promise<string> {
  let buffer = "";
  if (server.stdout) {
    for await (const chunk of server.stdout) {
      buffer += String(chunk);
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(buffer);
      if (match) return match[0];
    }
  }
  throw new Error("Fixture server did not report a loopback URL");
}

async function runChecked(
  command: string[],
  args: string[],
  cwd: string,
): Promise<void> {
  const child = spawn(command[0]!, args, { cwd, stdio: "inherit" });
  await new Promise<void>((resolve) => child.once("close", () => resolve()));
  if (child.exitCode !== 0) {
    throw new Error(
      `${command[0]} ${args.join(" ")} exited with ${child.exitCode ?? child.signalCode}`,
    );
  }
}

async function runProbe(args: string[], timeoutSeconds: number): Promise<void> {
  const child = spawn(probe, args, { stdio: "inherit" });
  // The timer is cleared on close: an idle Bun.sleep would hold the event
  // loop open for the whole timeout after the probe already finished.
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

async function stop(server: ChildProcess): Promise<void> {
  const running = () => server.exitCode === null && server.signalCode === null;
  if (running()) server.kill();
  const timedOut = await new Promise<boolean>((resolve) => {
    if (!running()) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => resolve(true), 5000);
    server.once("exit", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  if (timedOut) server.kill("SIGKILL");
}

async function main(): Promise<void> {
  await runChecked(["bun"], ["tools/stage-extensions.ts"], ROOT);
  const inventory = JSON.parse(
    readFileSync(
      path.join(ROOT, "out", "extensions", "inventory.json"),
      "utf8",
    ),
  ) as Record<string, { path: string }>;
  const bramble = path.join(ROOT, "..", inventory["bramble"]!.path);
  const ublock = path.join(ROOT, inventory["uBOLite"]!.path);
  const server = spawn("bun", ["tools/fixtures.ts"], { cwd: ROOT });
  try {
    const base = await fixtureUrl(server);
    await runProbe(
      [
        base,
        bramble,
        ublock,
        path.join(ROOT, "out", "extensions", "inventory.json"),
      ],
      300,
    );
  } finally {
    await stop(server);
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
