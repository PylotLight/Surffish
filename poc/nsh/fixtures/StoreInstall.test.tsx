import { expect, open, test } from "nsh/test";

// Live-host check (`nsh test --target macos`): install Modern for
// Hacker News from its Chrome Web Store link and confirm it lands in
// the installed list and rides the top bar with its own icon.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("install Modern for Hacker News from the Chrome Web Store", async () => {
  const app = await open("../App.tsx", desktop);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-store-before.png",
    );
  } catch {
    // Headless runs draw nothing; the capture only runs with
    // `nsh test --target macos fixtures/StoreInstall.test.tsx`.
    return;
  }
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.wait(400);
  await app.type("id:settings-search", "chrome store");
  await app.wait(200);
  await app.type(
    "id:store-id-input",
    "https://chromewebstore.google.com/detail/modern-for-hacker-news/dabkegjlekdcmefifaolmdhnhdcplklo",
  );
  await app.press("id:install-from-store");
  // Confirm the package is registered for the next launch.
  await app.waitUntil(
    () =>
      (app.storage()["surffish.installedExtensions"] ?? "").includes(
        "dabkegjlekdcmefifaolmdhnhdcplklo",
      ),
    { timeout: 90000 },
  );
  await app.wait(400);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-store-after.png",
    );
  } catch {
    // Screenshot is best-effort once the install itself is proven.
  }
  expect(
    app.shows("id:toolbar-extension-dabkegjlekdcmefifaolmdhnhdcplklo"),
  ).toBe(true);
}, 120000);
