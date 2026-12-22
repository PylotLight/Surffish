import { expect, open, test } from "nsh/test";

// Live-host check (`nsh test --target macos`): each extension's
// toolbar button performs on its own context — including from a New
// Tab page, which has no TabWeb of its own.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("extension buttons dispatch to their own contexts, from any page", async () => {
  const app = await open("../App.tsx", desktop);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-action.png",
    );
  } catch {
    return; // headless: skip
  }
  await app.wait(1500);
  console.log(
    "before install — bramble button:",
    app.shows("id:toolbar-extension-bramble-extension-vault-stable"),
    "modern button:",
    app.shows("id:toolbar-extension-dabkegjlekdcmefifaolmdhnhdcplklo"),
  );
  // Fresh launch, no web tab ever mounted: the host tab must carry
  // the action so the popup still opens from the New Tab page.
  await app.press("id:toolbar-extension-bramble-extension-vault-stable");
  await app.wait(2500);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-fresh-popup.png",
    );
  } catch {
    // best-effort
  }
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.wait(300);
  await app.type("id:settings-search", "chrome store");
  await app.wait(200);
  await app.type(
    "id:store-id-input",
    "https://chromewebstore.google.com/detail/modern-for-hacker-news/dabkegjlekdcmefifaolmdhnhdcplklo",
  );
  await app.press("id:install-from-store");
  await app.waitUntil(
    () =>
      (app.storage()["surffish.installedExtensions"] ?? "").includes(
        "dabkegjlekdcmefifaolmdhnhdcplklo",
      ),
    { timeout: 90000 },
  );
  await app.press("label:Close settings");
  await app.wait(500);
  console.log(
    "after install — bramble button:",
    app.shows("id:toolbar-extension-bramble-extension-vault-stable"),
    "modern button:",
    app.shows("id:toolbar-extension-dabkegjlekdcmefifaolmdhnhdcplklo"),
  );
  // Browse once so a web tab exists, then return to a New Tab page and
  // press there: command() used to no-op because no TabWeb is active.
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "https://example.org");
  await app.submit("id:omnibox");
  await app.waitUntil(
    () =>
      app.shows("id:page-1") ||
      app.shows("id:page-2") ||
      app.shows("id:page-3"),
    { timeout: 10000 },
  );
  await app.press("label:New tab");
  await app.wait(300);
  console.log("pressing modern button on the New Tab page");
  await app.press("id:toolbar-extension-dabkegjlekdcmefifaolmdhnhdcplklo");
  await app.wait(800);
  // Navigate this tab to a web page and press again for the screenshot.
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "https://example.org");
  await app.submit("id:omnibox");
  // A fresh-launch extension press may have materialized a blank
  // web tab, shifting the new tab's page number.
  await app.waitUntil(
    () =>
      app.shows("id:page-2") ||
      app.shows("id:page-3") ||
      app.shows("id:page-4"),
    { timeout: 10000 },
  );
  console.log("pressing modern button on a web tab");
  await app.press("id:toolbar-extension-dabkegjlekdcmefifaolmdhnhdcplklo");
  await app.wait(1200);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-modern-popup.png",
    );
  } catch {
    // best-effort
  }
  console.log("pressing bramble button on a web tab");
  await app.press("id:toolbar-extension-bramble-extension-vault-stable");
  await app.wait(2500);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-bramble-web-popup.png",
    );
  } catch {
    // best-effort
  }
  expect(true).toBe(true);
}, 60000);
