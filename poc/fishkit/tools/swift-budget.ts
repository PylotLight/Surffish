// F11: Swift/Blood replacement budget. Classifies every Swift source by its
// imports and whether it wraps the Blood ABI, so the native surface stays
// provably minimal and any growth is an explicit decision:
//
//   blood-backed  wraps the fishcore C ABI (the reducer the Blood UI shares)
//   native-glue   imports AppKit/WebKit/QuartzCore — windows, controls, WKWebView
//   pure-logic    Foundation/CoreGraphics only — the backlog Blood could absorb
//
// Enforced invariants: exactly one blood-backed file, native-glue must really
// import a UI framework, pure-logic files must be listed in the backlog and
// nothing imports outside the allowed frameworks.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const ALLOWED = new Set([
  "AppKit",
  "WebKit",
  "QuartzCore",
  "CoreGraphics",
  "Foundation",
  // F16: BrambleKeys ports NSH's bramble_touch_id.m — the biometric
  // ceremony and keychain secret store are Apple-object surfaces.
  "LocalAuthentication",
  "Security",
]);
const UI = new Set(["AppKit", "WebKit", "QuartzCore"]);
const BACKLOG = new Set([
  "Policy.swift",
  "History.swift",
  "Session.swift",
  "Perf.swift",
  "Downloads.swift",
  // F16: key/secret storage and validation are pure logic; only the
  // injected authorizer and secret-store protocols touch Apple surfaces.
  "BrambleKeys.swift",
  // F17: the settings store is pure defaults logic with an injected NSH
  // reader — the strongest blood-backlog candidate so far.
  "Settings.swift",
]);
const BLOOD_BACKED = new Set(["Model.swift"]);

type Verdict = "blood-backed" | "native-glue" | "pure-logic";

interface Row {
  file: string;
  verdict: Verdict;
  imports: string[];
}

const sources = [
  ...readdirSync(path.join(ROOT, "lab"))
    .filter((name) => name.endsWith(".swift"))
    .map((name) => path.join("lab", name)),
  "examples/status/main.swift",
].sort();

const rows: Row[] = [];
for (const file of sources) {
  const text = readFileSync(path.join(ROOT, file), "utf8");
  const imports = [...text.matchAll(/^import (\w+)/gm)]
    .map((match) => match[1])
    .filter((name): name is string => Boolean(name));
  for (const name of imports) {
    if (!ALLOWED.has(name)) {
      console.error(
        `swift-budget: ${file} imports ${name}, outside ${[...ALLOWED].join(", ")}`,
      );
      process.exit(1);
    }
  }
  const blood = /fish_step|blood_last_trap_code|blood_thread_enter/.test(text);
  const verdict: Verdict = blood
    ? "blood-backed"
    : imports.some((name) => UI.has(name))
      ? "native-glue"
      : "pure-logic";
  rows.push({ file, verdict, imports });
}

const byVerdict = (verdict: Verdict) =>
  rows.filter((row) => row.verdict === verdict).map((row) => row.file);
const backed = byVerdict("blood-backed").map((file) => path.basename(file));
if (backed.length !== 1 || !BLOOD_BACKED.has(backed[0] ?? "")) {
  console.error(
    `swift-budget: blood-backed set is ${JSON.stringify(backed)}, expected ${[...BLOOD_BACKED]}`,
  );
  process.exit(1);
}
for (const row of rows) {
  if (
    row.verdict === "native-glue" &&
    !row.imports.some((name) => UI.has(name))
  ) {
    console.error(
      `swift-budget: ${row.file} claims native-glue without a UI framework`,
    );
    process.exit(1);
  }
  if (row.verdict === "pure-logic" && !BACKLOG.has(path.basename(row.file))) {
    console.error(
      `swift-budget: ${row.file} is pure-logic but missing from the replacement backlog`,
    );
    process.exit(1);
  }
  if (row.verdict !== "pure-logic" && BACKLOG.has(path.basename(row.file))) {
    console.error(
      `swift-budget: ${row.file} left the pure-logic backlog without a decision`,
    );
    process.exit(1);
  }
}

for (const row of rows) {
  console.log(
    `${row.file.padEnd(34)} ${row.verdict.padEnd(12)} ${row.imports.join(", ") || "(blood header only)"}`,
  );
}
console.log(
  `Swift budget: ${backed.length} blood-backed, ${byVerdict("native-glue").length} native-glue, ` +
    `${byVerdict("pure-logic").length} pure-logic backlog (${byVerdict("pure-logic").join(", ")}).`,
);
