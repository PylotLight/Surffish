// Use a fresh WebKit store per run. Never accept an app profile ID.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const probe = path.join(ROOT, "out", "check-stores");
const TIMEOUT = 20;

async function runProbe(args: string[]): Promise<void> {
  const child = spawn(probe, args, { stdio: "inherit" });
  // The timer is cleared on close: an idle Bun.sleep would hold the event
  // loop open for the whole timeout after the probe already finished.
  const timedOut = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), TIMEOUT * 1000);
    child.once("close", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  if (timedOut) {
    child.kill();
    throw new Error(`timed out after ${TIMEOUT}s: ${probe} ${args.join(" ")}`);
  }
  if (child.exitCode !== 0) {
    throw new Error(
      `${probe} ${args.join(" ")} exited with ${child.exitCode ?? child.signalCode}`,
    );
  }
}

async function main(): Promise<void> {
  await runProbe([]);
  const identifier = "f15c0000" + randomUUID().slice(8);
  try {
    for (const phase of ["write", "reopen", "confirm"]) {
      await runProbe([phase, identifier]);
    }
  } finally {
    await runProbe(["cleanup", identifier]);
  }
  console.log(
    "Passed persistent WebKit cookie relaunch, clear, second relaunch and removal",
  );
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
