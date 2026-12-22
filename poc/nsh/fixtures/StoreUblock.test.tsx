import { expect, open, test } from "nsh/test";

// Live macOS check for installing directly from a Chrome Web Store listing.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("browse the Chrome Web Store and install uBlock Origin Lite", async () => {
  const app = await open("../App.tsx", desktop);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-store-ublock.png",
    );
  } catch {
    return; // headless: skip
  }
  const id = "ddkjiahejlhfcafbddmgiahcphecmpfh";
  await app.keyboard.press("mod+l");
  await app.type(
    "id:omnibox",
    `https://chromewebstore.google.com/detail/ublock-origin-lite/${id}`,
  );
  await app.submit("id:omnibox");
  await app.waitUntil(() => app.shows("label:Add to Surffish"), {
    timeout: 30000,
  });
  await app.press("id:store-listing-install");
  await app.waitUntil(
    () => (app.storage()["surffish.installedExtensions"] ?? "").includes(id!),
    { timeout: 90000 },
  );
  expect(app.shows(`id:toolbar-extension-${id!}`)).toBe(true);
}, 180000);
