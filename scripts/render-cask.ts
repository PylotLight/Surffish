import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const templatePath = join(root, "Casks", "surffish.rb.tmpl");

/** Render the Homebrew cask for a published zip from the template in this repo. */
export function renderCask(version: string, shaArm64: string): string {
  if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version))
    throw new Error(
      `--version is required and must be semver, got '${version}'`,
    );
  if (!shaArm64 || !/^[0-9a-f]{64}$/.test(shaArm64))
    throw new Error(
      "--sha256-arm64 must be a lowercase 64-character SHA-256 hex digest",
    );
  const cask = readFileSync(templatePath, "utf8")
    .replaceAll("{{VERSION}}", version)
    .replaceAll("{{SHA256_ARM64}}", shaArm64);
  if (cask.includes("{{"))
    throw new Error("template still has unfilled placeholders");
  return cask;
}

function fail(message: string): never {
  console.error(`[render-cask] error: ${message}`);
  process.exit(1);
}

if (import.meta.main) {
  function argValue(flag: string): string | undefined {
    const index = process.argv.indexOf(flag);
    return index < 0 ? undefined : process.argv[index + 1];
  }

  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(
      "Usage: bun scripts/render-cask.ts --version X.Y.Z --sha256-arm64 HEX [--out PATH]",
    );
    console.log("The ARM64 SHA-256 must be for the published zip asset.");
    console.log("Without --out, prints the rendered cask to stdout.");
    process.exit(0);
  }

  let cask: string;
  try {
    cask = renderCask(
      argValue("--version") ?? "",
      argValue("--sha256-arm64") ?? "",
    );
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }

  const output = argValue("--out");
  if (output) {
    const outputPath = resolve(output);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, cask, "utf8");
    console.log(`[render-cask] wrote ${outputPath}`);
  } else {
    process.stdout.write(cask);
  }
}
