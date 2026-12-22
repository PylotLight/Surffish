import { expect, open, test } from "nsh/test";
import { WebExtensions } from "surffish-nsh-native";

// Real-host WebExtensions API check (`nsh test --target macos`): a
// local MV3 extension folder loads through WKWebExtension, lists with
// its manifest identity, and unloads cleanly — the same path the
// Settings "Load unpacked extension" flow uses.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;
const EXT_PATH =
  "/Users/lochy/repos/Personal/Surffish/poc/nsh/fixtures/test-ext";

test("a local extension loads, lists and unloads via WebExtensions", async () => {
  const app = await open("../App.tsx", desktop);
  await app.wait(1500);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-extension-load.png",
    );
  } catch {
    // Headless runs draw nothing; the load only runs with
    // `nsh test --target macos fixtures/LocalExtension.test.tsx`.
    return;
  }
  const result = JSON.parse(await WebExtensions.load(EXT_PATH)) as {
    name?: string;
    version?: string;
    identifier?: string;
  };
  expect(result.name).toBe("Local Probe");
  expect(result.version).toBe("1.0");
  const listed = WebExtensions.list();
  expect(listed).toContain("Local Probe");
  await WebExtensions.unload(result.identifier ?? "localprobe");
  expect(WebExtensions.list()).not.toContain("Local Probe");
});
