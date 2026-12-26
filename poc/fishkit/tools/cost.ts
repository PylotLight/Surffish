// P02 idle cost: seed the F10 session per tab count, launch each browser
// build with FISHKIT_PERF=1, wait for first-usable, settle, idle and
// deep-idle, then sample the process tree with ps and write out/cost.json.
// Surffish restores the support-dir JSON session ahead of the legacy
// defaults seed, so it runs against an isolated profile with a seeded
// N-tab session; the Swift lab hosts keep the defaults seed. Each sample
// carries the tree's cumulative CPU seconds, so idleCpuMs /
// deepIdleCpuMs are the steady wake-up cost across each window, and
// deepIdleDeltaKb exposes retained-state growth two samples would miss.
// The PID method attributes the app, its ppid descendants and WebKit XPC
// services born during the launch; a teardown pass keeps only processes
// that exit with the app, so a concurrent WebKit app cannot leak in.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = path.join(ROOT, "out");
const TARGETS = ["Surffish", "FishKitLab", "FishKitControl"];
const TAB_COUNTS = [0, 1, 5, 20];
const SESSION_KEY = "fishkit.session.ephemeral";
const SESSION_PERSISTENT_KEY = "fishkit.session.persistent";
const TIMEOUT = 10;
const SETTLE_MS = 2000;
const IDLE_MS = 2000;
// A third sample after a further idle window: growth between the idle and
// deep-idle snapshots is the retained-state / snapshot-cache signal that two
// samples cannot show.
const DEEP_IDLE_MS = 3000;
const KILL_GRACE_MS = 5000;
const TEARDOWN_MS = 2000;
const PATTERN = /^FISHKIT_PERF ([a-z-]+)=([0-9.]+)$/;

interface PsRow {
  pid: number;
  ppid: number;
  rss: number;
  cpu: number;
  cpuTimeS: number;
  wq: number;
  comm: string;
}

interface CostSample {
  atMs: number;
  processes: number;
  rssKb: number;
  webkitProcesses: number;
  cpuPct: number;
  cpuTimeS: number;
  workqueueThreads: number;
  comms: string[];
  usable: boolean;
}

interface CostRow {
  target: string;
  tabs: number;
  processes: number;
  rssKb: number;
  webkitProcesses: number;
  idleDeltaKb: number;
  deepIdleDeltaKb: number;
  idleCpuMs: number;
  deepIdleCpuMs: number;
  samples: CostSample[];
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function defaults(args: string[]): { status: number; stdout: string } {
  const result = spawnSync("defaults", args, { encoding: "utf8" });
  return { status: result.status ?? 1, stdout: result.stdout ?? "" };
}

/** Export the whole target domain before the run; null when it does not exist. */
function exportDomain(domain: string): string | null {
  const result = defaults(["export", domain, "-"]);
  return result.status === 0 ? result.stdout : null;
}

/** Delete-then-import the prior domain so repeated harness runs stay clean. */
function restoreDomain(domain: string, prior: string | null): void {
  defaults(["delete", domain]);
  if (prior === null) return;
  const file = path.join(OUT, "cost-prior.plist");
  writeFileSync(file, prior);
  defaults(["import", domain, file]);
}

/**
 * Seed the F10 session record for one launch. The Swift hosts read the
 * lab/Session.swift Codable shape as UserDefaults data (JSON blob); FishWindow
 * reads a value-only dictionary in the same key, so each target gets the
 * shape its host parses. Empty URL entries restore as fixture tabs.
 */
function seed(domain: string, target: string, tabs: number): void {
  const urls = Array.from({ length: tabs }, () => "<string></string>").join("");
  const record =
    target === "Surffish"
      ? `<dict>\n<key>urls</key><array>${urls}</array>\n<key>selected</key><integer>0</integer>\n</dict>`
      : (() => {
          const json = `{"urls":[${Array.from({ length: tabs }, () => '""').join(",")}],"selected":0,"pinned":false}`;
          return `<data>${Buffer.from(json).toString("hex")}</data>`;
        })();
  const file = path.join(OUT, "cost-seed.plist");
  // Surffish's default profile is persistent and its empty-JSON fallback
  // reads fishkit.session.persistent, while the Swift hosts read the
  // ephemeral key. Seed both so a 0-tab run cannot leak a stale record.
  writeFileSync(
    file,
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n` +
      `<key>${SESSION_PERSISTENT_KEY}</key>\n${record}\n` +
      `<key>${SESSION_KEY}</key>\n${record}\n</dict></plist>\n`,
  );
  const result = defaults(["import", domain, file]);
  if (result.status !== 0) {
    throw new Error(`defaults import failed for ${domain}: ${result.stdout}`);
  }
}

/**
 * Parse a ps `time=` cumulative CPU-time field into seconds. macOS prints
 * "mm:ss.cc", and for long-running processes "hh:mm:ss" or "[dd-]hh:mm:ss".
 * Unparseable values collapse to 0 so one odd row cannot poison a sample.
 */
function parseCpuTimeSecs(value: string): number {
  const clean = value.trim();
  if (!clean) return 0;
  let body = clean;
  let days = 0;
  const dash = body.indexOf("-");
  if (dash >= 0) {
    const dayPart = Number(body.slice(0, dash));
    if (Number.isFinite(dayPart)) days = dayPart;
    body = body.slice(dash + 1);
  }
  const parts = body.split(":").map((part) => Number(part));
  if (parts.length === 0 || parts.some((part) => !Number.isFinite(part)))
    return 0;
  if (parts.length === 2) return days * 86400 + parts[0]! * 60 + parts[1]!;
  if (parts.length === 3)
    return days * 86400 + parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return 0;
}

/**
 * Surffish restores the JSON session in the support directory ahead of the
 * legacy UserDefaults record, so the defaults seed alone never reached it.
 * Write a fresh isolated profile with an N-tab empty-URL session instead:
 * every launch then restores exactly `tabs` fixture tabs (selected tab awake,
 * the rest asleep) with no favicons, history or settings carry-over.
 */
export function seedProfile(dir: string, tabs: number): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const field = (value: string): string =>
    Array.from({ length: tabs }, () => value).join(",");
  const json =
    `{"version":2,"selected":0,"active_space":0,` +
    `"urls":[${field('""')}],"titles":[${field('"New Tab"')}],` +
    `"pinned":[${field("false")}],"spaces":[${field("0")}],` +
    `"tab_groups":[${field("0")}],` +
    `"group_ids":[],"group_names":[],"group_colors":[],` +
    `"group_collapsed":[],"group_clock":0}`;
  writeFileSync(path.join(dir, "session-persistent.json"), json);
}

/** One ps table: pid, ppid, RSS kB, %cpu, cumulative CPU seconds, workqueue threads and comm. */
function sample(): PsRow[] {
  const result = spawnSync(
    "ps",
    ["-axo", "pid=,ppid=,rss=,%cpu=,time=,wq=,comm="],
    {
      encoding: "utf8",
    },
  );
  const rows: PsRow[] = [];
  for (const line of (result.stdout ?? "").split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 7) continue;
    const pid = Number(fields[0]);
    const ppid = Number(fields[1]);
    const rss = Number(fields[2]);
    const cpu = Number(fields[3]);
    const cpuTimeS = parseCpuTimeSecs(fields[4]!);
    const wq = Number(fields[5]);
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue;
    rows.push({
      pid,
      ppid,
      rss: Number.isFinite(rss) ? rss : 0,
      cpu: Number.isFinite(cpu) ? cpu : 0,
      cpuTimeS,
      wq: Number.isFinite(wq) ? wq : 0,
      comm: fields.slice(6).join(" "),
    });
  }
  return rows;
}

/**
 * The app plus its ppid descendants plus WebKit XPC services born during this
 * launch. WebKit helpers reparent to launchd (ppid 1), so a pure ppid walk
 * misses them; the before-set excludes helpers that predate the launch and
 * run()'s teardown pass drops helpers that stay alive after the app exits.
 */
function tree(root: number, rows: PsRow[], before: Set<number>): PsRow[] {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const children = new Map<number, number[]>();
  for (const row of rows) {
    const list = children.get(row.ppid);
    if (list) list.push(row.pid);
    else children.set(row.ppid, [row.pid]);
  }
  const found = new Set<number>([root]);
  const queue = [root];
  while (queue.length > 0) {
    const parent = queue.shift()!;
    for (const child of children.get(parent) ?? []) {
      if (!found.has(child)) {
        found.add(child);
        queue.push(child);
      }
    }
  }
  for (const row of rows) {
    if (
      !found.has(row.pid) &&
      !before.has(row.pid) &&
      row.comm.includes("WebKit")
    ) {
      found.add(row.pid);
    }
  }
  return [...found]
    .map((pid) => byPid.get(pid))
    .filter((row) => row !== undefined);
}

function metrics(rows: PsRow[], usable: boolean, atMs: number): CostSample {
  return {
    atMs,
    processes: rows.length,
    rssKb: rows.reduce((total, row) => total + row.rss, 0),
    webkitProcesses: rows.filter((row) => row.comm.includes("WebKit")).length,
    cpuPct:
      Math.round(rows.reduce((total, row) => total + row.cpu, 0) * 100) / 100,
    cpuTimeS:
      Math.round(rows.reduce((total, row) => total + row.cpuTimeS, 0) * 1000) /
      1000,
    workqueueThreads: rows.reduce((total, row) => total + row.wq, 0),
    comms: rows.map((row) => path.basename(row.comm)).sort(),
    usable,
  };
}

async function run(
  target: string,
  exe: string,
  tabs: number,
  before: Set<number>,
  supportDir?: string,
): Promise<CostRow> {
  const started = Date.now();
  const child = spawn(exe, {
    env: {
      ...process.env,
      FISHKIT_PERF: "1",
      ...(supportDir !== undefined ? { FISHKIT_SUPPORT_DIR: supportDir } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let usable = false;
  // The timer is cleared on close: an idle Bun.sleep would hold the event
  // loop open for the whole timeout after the mark already arrived. The
  // windowless Swift hosts and an empty session never mark first-usable, so
  // the bounded wait ends and sampling proceeds on whatever is alive.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, TIMEOUT * 1000);
    const check = (line: string): void => {
      const match = PATTERN.exec(line);
      if (match && match[1] === "first-usable") {
        usable = true;
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout?.on("data", (chunk: unknown) => {
      for (const line of String(chunk).split(/\r?\n/)) check(line);
    });
    // Drain stderr so a chatty launch cannot fill the pipe and block.
    child.stderr?.on("data", () => {});
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const root = child.pid ?? -1;
  const firstTree = tree(root, sample(), before);
  const firstAtMs = Date.now() - started;
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
  const secondTree = tree(root, sample(), before);
  const secondAtMs = Date.now() - started;
  await new Promise((resolve) => setTimeout(resolve, DEEP_IDLE_MS));
  const deepTree = tree(root, sample(), before);
  const deepAtMs = Date.now() - started;
  child.kill();
  const closed = child.exitCode !== null || child.signalCode !== null;
  if (!closed) {
    const stillRunning = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(true), KILL_GRACE_MS);
      child.once("close", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    if (stillRunning) child.kill("SIGKILL");
  }
  // Attribution needs a teardown pass: WebKit XPC helpers reparent to
  // launchd, so processes born during the window are only ours when they
  // exit with the app. A concurrent WebKit app elsewhere on the machine
  // stays alive and drops out of every sample.
  await new Promise((resolve) => setTimeout(resolve, TEARDOWN_MS));
  const alive = new Set(sample().map((row) => row.pid));
  const owned = (row: PsRow): boolean =>
    row.pid === root || !alive.has(row.pid);
  const first = metrics(firstTree.filter(owned), usable, firstAtMs);
  const second = metrics(secondTree.filter(owned), usable, secondAtMs);
  const deep = metrics(deepTree.filter(owned), usable, deepAtMs);
  return {
    target,
    tabs,
    processes: first.processes,
    rssKb: first.rssKb,
    webkitProcesses: first.webkitProcesses,
    idleDeltaKb: second.rssKb - first.rssKb,
    deepIdleDeltaKb: deep.rssKb - second.rssKb,
    // Cumulative CPU seconds consumed across the idle window — the steady
    // wake-up cost that a lifetime-average %cpu cannot show.
    idleCpuMs: Math.round((second.cpuTimeS - first.cpuTimeS) * 1000),
    deepIdleCpuMs: Math.round((deep.cpuTimeS - second.cpuTimeS) * 1000),
    samples: [first, second, deep],
  };
}

/** json.dumps(rows, indent=2) layout, matching the perf.json writer. */
function dumpCost(rows: CostRow[]): string {
  if (rows.length === 0) return "[]";
  const lines: string[] = ["["];
  rows.forEach((row, rowIndex) => {
    lines.push("  {");
    lines.push(`    "target": ${JSON.stringify(row.target)},`);
    lines.push(`    "tabs": ${row.tabs},`);
    lines.push(`    "processes": ${row.processes},`);
    lines.push(`    "rssKb": ${row.rssKb},`);
    lines.push(`    "webkitProcesses": ${row.webkitProcesses},`);
    lines.push(`    "idleDeltaKb": ${row.idleDeltaKb},`);
    lines.push(`    "deepIdleDeltaKb": ${row.deepIdleDeltaKb},`);
    lines.push(`    "idleCpuMs": ${row.idleCpuMs},`);
    lines.push(`    "deepIdleCpuMs": ${row.deepIdleCpuMs},`);
    lines.push(`    "samples": [`);
    row.samples.forEach((sampleRow, sampleIndex) => {
      const last = sampleIndex === row.samples.length - 1;
      lines.push("      {");
      lines.push(`        "atMs": ${sampleRow.atMs},`);
      lines.push(`        "processes": ${sampleRow.processes},`);
      lines.push(`        "rssKb": ${sampleRow.rssKb},`);
      lines.push(`        "webkitProcesses": ${sampleRow.webkitProcesses},`);
      lines.push(`        "cpuPct": ${JSON.stringify(sampleRow.cpuPct)},`);
      lines.push(`        "cpuTimeS": ${JSON.stringify(sampleRow.cpuTimeS)},`);
      lines.push(`        "workqueueThreads": ${sampleRow.workqueueThreads},`);
      lines.push(
        `        "comms": [${sampleRow.comms.map((comm) => JSON.stringify(comm)).join(", ")}],`,
      );
      lines.push(`        "usable": ${sampleRow.usable}`);
      lines.push(`      }${last ? "" : ","}`);
    });
    lines.push("    ]");
    lines.push(rowIndex === rows.length - 1 ? "  }" : "  },");
  });
  lines.push("]");
  return lines.join("\n");
}

function printTable(rows: CostRow[]): void {
  const width = Math.max(...rows.map((row) => row.target.length));
  const numberWidth = Math.max(
    ...rows.flatMap((row) =>
      [
        String(row.tabs),
        String(row.processes),
        String(row.webkitProcesses),
        String(row.rssKb),
        String(row.idleDeltaKb),
        String(row.deepIdleDeltaKb),
        String(row.idleCpuMs),
        String(row.deepIdleCpuMs),
      ].map((value) => value.length),
    ),
  );
  for (const row of rows) {
    console.log(
      [
        row.target.padEnd(width),
        `tabs=${String(row.tabs).padStart(numberWidth)}`,
        `procs=${String(row.processes).padStart(numberWidth)}`,
        `webkit=${String(row.webkitProcesses).padStart(numberWidth)}`,
        `rss=${String(row.rssKb).padStart(numberWidth)}kb`,
        `delta=${String(row.idleDeltaKb).padStart(numberWidth)}kb`,
        `deep=${String(row.deepIdleDeltaKb).padStart(numberWidth)}kb`,
        `idleCpu=${String(row.idleCpuMs).padStart(numberWidth)}ms`,
        `deepCpu=${String(row.deepIdleCpuMs).padStart(numberWidth)}ms`,
      ].join("  "),
    );
  }
}

async function main(): Promise<void> {
  const rows: CostRow[] = [];
  for (const name of TARGETS) {
    const exe = path.join(OUT, `${name}.app`, "Contents", "MacOS", name);
    if (!isFile(exe)) {
      console.error(`missing build: ${exe}; run bash lab.sh verify first`);
      process.exit(1);
    }
    const domain =
      name === "Surffish"
        ? "com.pylotlight.surffish.dev"
        : `com.pylotlight.fishkit.${name}`;
    const prior = exportDomain(domain);
    for (const tabs of TAB_COUNTS) {
      seed(domain, name, tabs);
      // Surffish prefers the support-dir JSON session over the legacy seed;
      // give it an isolated profile so the tab count is what restores.
      const supportDir =
        name === "Surffish" ? path.join(OUT, "cost-profile") : undefined;
      if (supportDir !== undefined) seedProfile(supportDir, tabs);
      const before = new Set(sample().map((row) => row.pid));
      rows.push(await run(name, exe, tabs, before, supportDir));
    }
    restoreDomain(domain, prior);
  }
  writeFileSync(path.join(OUT, "cost.json"), `${dumpCost(rows)}\n`);
  printTable(rows);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
