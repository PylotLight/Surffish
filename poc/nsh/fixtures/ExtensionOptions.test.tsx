import { expect, open, test } from "nsh/test";

// Live macOS check: an extension's options page (a webkit-extension://
// URL) loads in a tab, not via the external-app prompt.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("opening an extension's options page loads it in a tab", async () => {
  const app = await open("../App.tsx", {
    ...desktop,
    storage: {
      "surffish.installedExtensions": JSON.stringify([
        {
          identifier: "bramble-extension-vault-stable",
          name: "Bramble",
          version: "",
          sourcePath: "extensions/bramble",
        },
      ]),
    },
  });
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-extension-options.png",
    );
  } catch {
    return; // headless: skip
  }
  await app.waitUntil(
    () => app.shows("id:toolbar-extension-bramble-extension-vault-stable"),
    { timeout: 20000 },
  );
  // A fresh web tab created after the extension loaded.
  await app.keyboard.press("mod+t");
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "https://example.org");
  await app.submit("id:omnibox");
  await app.waitUntil(() => app.shows("id:page-2"), { timeout: 15000 });
  await app.rightClick("id:toolbar-extension-bramble-extension-vault-stable");
  await app.chooseMenuItem("Open Bramble options");
  await app.waitUntil(
    () => (app.value("id:omnibox") ?? "").startsWith("webkit-extension://"),
    { timeout: 15000 },
  );
  expect(app.texts()).not.toContain("wants to open an external app");
  await app.wait(3000);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-extension-options.png",
  );
});
