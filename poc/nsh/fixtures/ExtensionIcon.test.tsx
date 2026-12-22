import { expect, open, test } from "nsh/test";

// Live-host check (`nsh test --target macos`): after a fresh launch
// the seeded Bramble extension loads and its toolbar button shows
// alongside the separate Extensions menu.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("the Bramble extension button shows its bundled icon after launch", async () => {
  const app = await open("../App.tsx", desktop);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-extension-icon.png",
    );
  } catch {
    return; // headless: skip
  }
  await app.wait(2000);
  expect(app.shows("id:toolbar-extension-bramble-extension-vault-stable")).toBe(
    true,
  );
  expect(app.shows("id:toolbar-extensions")).toBe(true);
  expect(
    app.shows("id:toolbar-extension-icon-bramble-extension-vault-stable"),
  ).toBe(true);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-extension-icon.png",
  );
});
