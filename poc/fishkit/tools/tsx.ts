import { copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";

const root = new URL("..", import.meta.url).pathname;
const directory = path.join(root, "out/js");
await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });
const result = await Bun.build({
  entrypoints: [
    path.join(root, "kit/js/fixtures/Counter.tsx"),
    path.join(root, "kit/js/fixtures/TabNotice.tsx"),
  ],
  outdir: directory,
  format: "iife",
  target: "browser",
  minify: false,
  jsx: { factory: "h", fragment: "Fragment" },
});
if (!result.success) {
  console.error(result.logs);
  process.exit(1);
}
for (const output of result.outputs) {
  const target = path.join(
    root,
    "out",
    `${path.basename(output.path, ".js").toLowerCase()}.js`,
  );
  await copyFile(output.path, target);
  console.log(`Built ${target} from ${output.path}`);
}
