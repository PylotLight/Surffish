// Five fresh launches per browser build; report FISHKIT_PERF samples.
import { spawn } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { seedProfile } from "./cost.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = path.join(ROOT, "out");
const TARGETS = ["Surffish", "FishKitLab", "FishKitControl"];
const SAMPLES = 5;
const TIMEOUT = 10;
const PATTERN = /^FISHKIT_PERF ([a-z-]+)=([0-9.]+)$/;

interface MarkStats {
  count: number;
  values: number[];
  median: number | null;
}

interface PerfRow {
  target: string;
  samples: number;
  marks: Array<[string, MarkStats]>;
}

/** CPython repr() for a float: shortest round-trip digits, Python's exponent layout. */
function reprFloat(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (value === Infinity) return "inf";
  if (value === -Infinity) return "-inf";
  if (Object.is(value, -0)) return "-0.0";
  if (value === 0) return "0.0";
  const magnitude = Math.abs(value);
  if (magnitude < 1e-4 || magnitude >= 1e16) {
    for (let digits = 1; digits <= 17; digits += 1) {
      const shortest = value.toExponential(digits - 1);
      if (Number(shortest) === value) {
        const [mantissa, exponent] = shortest.split("e");
        const power = Number(exponent);
        return `${mantissa}e${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
      }
    }
  }
  const text = String(value);
  return text.includes(".") || text.includes("e") ? text : `${text}.0`;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

async function run(
  target: string,
  env: NodeJS.ProcessEnv,
): Promise<Record<string, number[]>> {
  const child = spawn(target, { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk: unknown) => {
      output += String(chunk);
    });
  }
  // The timer is cleared on close: an idle Bun.sleep would hold the event
  // loop open for the whole timeout after the launch already finished.
  const timedOut = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), TIMEOUT * 1000);
    child.once("close", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  if (timedOut) {
    child.kill();
    const stillRunning = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(true), 5000);
      child.once("close", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    if (stillRunning) child.kill("SIGKILL");
  }
  const marks: Record<string, number[]> = {};
  for (const line of output.split(/\r?\n/)) {
    const match = PATTERN.exec(line);
    if (match) (marks[match[1]!] ??= []).push(Number(match[2]));
  }
  return marks;
}

function collect(
  target: string,
  samples: Array<Record<string, number[]>>,
): PerfRow {
  const keys = [
    ...new Set(samples.flatMap((sample) => Object.keys(sample))),
  ].sort();
  const marks: Array<[string, MarkStats]> = [];
  for (const key of keys) {
    const values = samples.flatMap((sample) =>
      sample[key] && sample[key]!.length > 0 ? [sample[key]![0]!] : [],
    );
    marks.push([
      key,
      {
        count: values.length,
        values,
        median: values.length > 0 ? median(values) : null,
      },
    ]);
  }
  return { target, samples: samples.length, marks };
}

/** json.dumps(rows, indent=2) layout, with Python float repr for the numbers. */
function dumpRows(rows: PerfRow[]): string {
  if (rows.length === 0) return "[]";
  const lines: string[] = ["["];
  rows.forEach((row, rowIndex) => {
    lines.push("  {");
    lines.push(`    "target": ${JSON.stringify(row.target)},`);
    lines.push(
      `    "samples": ${row.samples}${row.marks.length > 0 ? "," : ""}`,
    );
    row.marks.forEach(([key, stats], markIndex) => {
      const last = markIndex === row.marks.length - 1;
      lines.push(`    ${JSON.stringify(key)}: {`);
      lines.push(`      "count": ${stats.count},`);
      const values =
        stats.values.length === 0
          ? "[]"
          : `[\n${stats.values.map((value) => `        ${reprFloat(value)}`).join(",\n")}\n      ]`;
      lines.push(`      "values": ${values},`);
      lines.push(
        `      "median": ${stats.median === null ? "null" : reprFloat(stats.median)}`,
      );
      lines.push(`    }${last ? "" : ","}`);
    });
    lines.push(rowIndex === rows.length - 1 ? "  }" : "  },");
  });
  lines.push("]");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const baseEnv: NodeJS.ProcessEnv = { ...process.env, FISHKIT_PERF: "1" };
  const rows: PerfRow[] = [];
  for (const name of TARGETS) {
    const target = path.join(OUT, `${name}.app`, "Contents", "MacOS", name);
    if (!isFile(target)) {
      console.error(`missing build: ${target}; run bash lab.sh verify first`);
      process.exit(1);
    }
    const samples: Array<Record<string, number[]>> = [];
    for (let index = 0; index < SAMPLES; index += 1) {
      // Surffish restores the support-dir JSON session ahead of the legacy
      // defaults, so launch it against a fresh isolated 1-tab profile: the
      // selected fixture tab loads, which is what first-usable measures.
      let env = baseEnv;
      if (name === "Surffish") {
        const dir = path.join(OUT, "perf-profile");
        seedProfile(dir, 1);
        env = { ...baseEnv, FISHKIT_SUPPORT_DIR: dir };
      }
      samples.push(await run(target, env));
    }
    rows.push(collect(name, samples));
  }
  writeFileSync(path.join(OUT, "perf.json"), `${dumpRows(rows)}\n`);
  for (const row of rows) {
    console.log(`${row.target}: ${row.samples} samples`);
    for (const [key, stats] of row.marks) {
      console.log(
        `  ${key}: ${stats.count}/${row.samples} median=${stats.median === null ? "n/a" : reprFloat(stats.median)}`,
      );
      console.log(`    [${stats.values.map(reprFloat).join(", ")}]`);
    }
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
