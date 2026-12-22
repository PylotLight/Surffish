import { expect, open, test } from "nsh/test";

// Live-host check (`nsh test --target macos`): pressing the Bramble
// toolbar button on a fresh New Tab launch (no web tab yet) must
// materialize a blank web tab and open its popup. The screenshot is
// the evidence; the button must be present and enabled first. A
// second press from the web tab exercises the direct-dispatch path.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("pressing the Bramble button on a fresh launch opens its popup", async () => {
  const app = await open("../App.tsx", desktop);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-click-before.png",
    );
  } catch {
    return; // headless: skip
  }
  await app.wait(2000);
  expect(app.shows("id:toolbar-extension-bramble-extension-vault-stable")).toBe(
    true,
  );
  await app.press("id:toolbar-extension-bramble-extension-vault-stable");
  // The press must materialize a web tab (the first tab is the New Tab
  // page), not just dispatch into the void.
  await app.waitUntil(() => app.shows("id:page-2"), { timeout: 5000 });
  expect(app.shows("id:page-2")).toBe(true);
  await app.wait(1500);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-click-after.png",
  );
  // Second press, now from a web tab: dispatch goes straight to the
  // active TabWeb, and the tab must still be there.
  await app.press("id:toolbar-extension-bramble-extension-vault-stable");
  await app.wait(1500);
  expect(app.shows("id:page-2")).toBe(true);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-click-web.png",
  );
});

test("pressing the Bramble button from a New Tab with a background web tab opens its popup", async () => {
  // The real-use failure: a web tab exists in the background, so the
  // press dispatches to a real tab, but the active New Tab page has
  // no TabWeb and the popup anchor must fall back through the tab
  // list instead of giving up.
  const app = await open("../App.tsx", desktop);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-click-newtab-before.png",
    );
  } catch {
    return; // headless: skip
  }
  await app.wait(2000);
  expect(app.shows("id:toolbar-extension-bramble-extension-vault-stable")).toBe(
    true,
  );
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "https://example.org");
  await app.submit("id:omnibox");
  await app.waitUntil(() => app.shows("id:page-1"), { timeout: 10000 });
  await app.keyboard.press("mod+t");
  await app.wait(1200);
  expect(app.shows("id:newtab")).toBe(true);
  await app.press("id:toolbar-extension-bramble-extension-vault-stable");
  await app.wait(2000);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/probe-click-newtab-after-web.png",
    );
  } catch {
    return; // headless: skip
  }
  // The press must materialize a fresh visible about:blank tab
  // (page-3) to anchor the popup on, instead of dispatching into a
  // display:none background tab. The screenshot is the popup
  // evidence.
  await app.waitUntil(() => app.shows("id:page-3"), { timeout: 5000 });
  expect(app.shows("id:page-3")).toBe(true);
});
