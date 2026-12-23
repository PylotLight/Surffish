// Summarize manual gates for the current binaries without inferring GUI success.
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { OUT, ROOT, check, digest } from "./audit";

interface AuditTarget {
  sha256: string;
}

interface EvidenceRow {
  case: string;
  status: string;
  notes: string;
  capture?: string;
}

interface EvidenceRecord {
  target: string;
  sha256: string;
  reviewer: string;
  os: string;
  hardware: string;
  checks: EvidenceRow[];
}

const STATUSES = ["pass", "fail", "blocked", "unsupported", "manual pending"];
const CAPTURE_SUFFIXES = [".png", ".jpeg", ".jpg", ".heic"];
const BROWSER_GATE_PREFIXES = new Set(["B", "R", "W", "A"]);

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Path.resolve plus symlink resolution, like pathlib's resolve(strict=False). */
function resolveReal(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

function report(): void {
  const inventory = JSON.parse(
    readFileSync(path.join(OUT, "audit.json"), "utf8"),
  ) as { targets: Record<string, AuditTarget> };
  const cases = [
    ...readFileSync(path.join(ROOT, "TESTS.md"), "utf8").matchAll(
      /^\|\s*([A-Z]\d\d)\s*\|/gm,
    ),
  ].map((match) => match[1]!);
  check(
    new Set(cases).size === cases.length && cases.length >= 32,
    "Duplicate or missing acceptance IDs",
  );
  const owners = inventory.targets;
  const expectedOwners = [
    "FishWindow",
    "FishKitControl",
    "FishKitLab",
    "FishStatus",
  ];
  check(
    Object.keys(owners).length === expectedOwners.length &&
      expectedOwners.every((name) => name in owners),
    "Incomplete build inventory",
  );
  for (const [name, data] of Object.entries(owners)) {
    const binary = path.join(OUT, `${name}.app`, "Contents", "MacOS", name);
    check(data.sha256 === digest(binary), "Binaries changed; rerun audit");
  }

  const evidence = path.join(OUT, "evidence");
  mkdirSync(evidence, { recursive: true });
  const sources = readdirSync(evidence, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(evidence, entry.name, "checks.json"))
    .filter(isFile)
    .sort();
  const results = new Map<string, string>();
  for (const source of sources) {
    const record = JSON.parse(readFileSync(source, "utf8")) as EvidenceRecord;
    const target = record.target;
    check(target in owners, `${source}: unknown target`);
    const owner = owners[target];
    if (record.sha256 !== owner?.sha256) {
      console.log(
        `Historical evidence, excluded: ${path.basename(path.dirname(source))}`,
      );
      continue;
    }
    for (const key of ["reviewer", "os", "hardware"] as const) {
      const value = record[key];
      check(
        typeof value === "string" && value.trim() !== "",
        `${source}: missing ${key}`,
      );
    }
    for (const row of record.checks) {
      const code = row.case;
      const status = row.status;
      check(
        cases.includes(code) && STATUSES.includes(status),
        `${source}: invalid case or status`,
      );
      check(
        typeof row.notes === "string" && row.notes.trim() !== "",
        `${source}: no observations`,
      );
      if (code.startsWith("R") && status === "pass") {
        const sourceDirectory = path.dirname(source);
        const image = resolveReal(
          path.resolve(sourceDirectory, row.capture ?? ""),
        );
        check(
          path.dirname(image) === resolveReal(sourceDirectory) &&
            isFile(image) &&
            CAPTURE_SUFFIXES.includes(path.extname(image).toLowerCase()) &&
            statSync(image).size > 0,
          `${source}: missing local capture`,
        );
      }
      const key = [target, record.os, record.hardware, code].join("\u0000");
      check(
        !results.has(key),
        `Resolve duplicate verdict for (${[
          target,
          record.os,
          record.hardware,
          code,
        ]
          .map((value) => `'${value}'`)
          .join(", ")})`,
      );
      results.set(key, status);
    }
  }

  const browserGates = cases.filter((code) =>
    BROWSER_GATE_PREFIXES.has(code[0]!),
  );
  const statusGates = cases.filter((code) => code[0] === "S");
  for (const target of Object.keys(owners).sort()) {
    const gates = target === "FishStatus" ? statusGates : browserGates;
    const owner = owners[target];
    console.log(target, owner!.sha256);
    const cohorts = new Set<string>();
    for (const key of results.keys()) {
      const [name, os, hardware] = key.split("\u0000");
      if (name === target) cohorts.add(`${os}\u0000${hardware}`);
    }
    if (cohorts.size === 0) {
      const label = target === "FishStatus" ? "F7 S01" : "F0–F3";
      console.log(
        `  No manual evidence. ${gates.length} ${label} checks open.`,
      );
    }
    for (const cohort of [...cohorts].sort()) {
      const [os, hardware] = cohort.split("\u0000");
      const statuses = new Map<string, string>();
      for (const gate of gates) {
        statuses.set(
          gate,
          results.get([target, os, hardware, gate].join("\u0000")) ?? "unrun",
        );
      }
      const pending = gates.filter((gate) => statuses.get(gate) !== "pass");
      const counts = new Map<string, number>();
      for (const status of statuses.values()) {
        counts.set(status, (counts.get(status) ?? 0) + 1);
      }
      const tally = [...counts]
        .map(([status, count]) => `'${status}': ${count}`)
        .join(", ");
      console.log(`  ${os} / ${hardware}: {${tally}}`);
      console.log(
        "  Open:",
        pending.join(", ") || "none in this cohort; reviewer decision required",
      );
    }
  }
  console.log(
    "Report validation only. The command does not accept a host or advance to F4.",
  );
}

if (import.meta.main) {
  try {
    report();
  } catch (error) {
    console.error(
      `FishKit report failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
