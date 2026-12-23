import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1100, height: 760 } as const;

// A fresh launch opens the New Tab page, so tests that fire navigation
// events on `id:page-1` first navigate the tab to a web page.
const openWebTab = async (overrides?: object) => {
  const app = await open("./App.tsx", { ...desktop, ...overrides });
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "https://example.org");
  await app.submit("id:omnibox");
  await app.waitUntil(() => app.shows("id:page-1"));
  return app;
};

test("Settings reuses one tab and Cmd+W returns to its opener", async () => {
  const app = await openWebTab();
  const original = app.value("id:omnibox");
  await app.keyboard.press("mod+,");
  expect(app.shows("id:settings")).toBe(true);
  await app.keyboard.press("mod+,");
  await app.type("id:settings-search", "extension");
  await app.keyboard.press("mod+w");
  expect(app.shows("id:settings")).toBe(false);
  expect(app.shows("id:page-1")).toBe(true);
  expect(app.value("id:omnibox")).toBe(original);
});

test("Settings stays in the tab strip while browsing", async () => {
  const app = await openWebTab({ storage: { "surffish.rail": "true" } });
  await app.keyboard.press("mod+,");
  await app.type("id:settings-search", "extension");
  await app.keyboard.press("mod+t");
  expect(app.shows("id:newtab")).toBe(true);
  await app.press("id:settings-tab");
  expect(app.value("id:settings-search")).toBe("extension");
  await app.keyboard.press("mod+w");
  expect(app.shows("id:newtab")).toBe(true);
  expect(app.shows("id:settings-tab")).toBe(false);
});

test("toolbar menu opens library panels, pins actions and customizes the toolbar", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("History");
  expect(app.shows("id:history-search")).toBe(true);
  await app.keyboard.press("mod+shift+j");
  expect(app.shows("id:downloads-list")).toBe(true);
  await app.keyboard.press("mod+y");
  expect(app.shows("id:history-search")).toBe(true);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Pin to toolbar > History");
  expect(app.shows("id:toolbar-history")).toBe(true);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Customize toolbar…");
  expect(app.shows("id:toolbar-reset")).toBe(true);
});

test("the top band is static at the midpoint height", async () => {
  const app = await open("./App.tsx", desktop);
  // Between the old slim (28) and expanded (46) modes.
  expect(app.layout("id:toolbar")?.height).toBe(37);
  expect(app.layout("id:address-wrap")?.width).toBe(380);
  expect(app.layout("id:toolbar-back")?.height).toBe(27);
  // Hovering the band or heading for the page does not resize it.
  await app.hover("id:toolbar");
  await app.wait(400);
  expect(app.layout("id:toolbar")?.height).toBe(37);
  await app.hover("id:page-inset");
  await app.wait(400);
  expect(app.layout("id:toolbar")?.height).toBe(37);
  expect(app.layout("id:toolbar-back")?.height).toBe(27);
});

test("hovering the rail opens the panel and docks the page against it", async () => {
  const app = await open("./App.tsx", desktop);
  const initialPage = app.layout("id:page-inset")!;
  const compactRail = app.layout("id:vertical-tabs")!;
  const compactPin = app.layout("id:rail-pin")!;
  const back = app.layout("id:toolbar-back")!;
  const reload = app.layout("id:toolbar-reload")!;
  expect(app.layout("id:address-wrap")!.x - (reload.x + reload.width)).toBe(8);
  // Centered in the static 37pt band: (37 - 27) / 2.
  expect(back.y).toBe(5);
  expect(compactPin.x + compactPin.width).toBeLessThanOrEqual(initialPage.x);
  expect(compactPin.y + compactPin.height).toBe(
    compactRail.y + compactRail.height,
  );

  await app.hover("id:vertical-tabs");
  // The panel slides in over ~380ms; wait for it to settle.
  await app.wait(500);
  const hoveredPanel = app.layout("id:rail-panel")!;
  expect(hoveredPanel.width).toBeGreaterThan(0);
  // The panel is in flow directly under the band, flush at the left
  // edge — no gap, no absolute overlay over the page.
  expect(hoveredPanel.x).toBe(0);
  expect(hoveredPanel.y).toBe(initialPage.y);
  // No painted background: the panel surface shows the root view's
  // frame colour through the window's single native backdrop, as the
  // band does, so the junction is one material, not two tones.
  const surface = app.viewStyle("id:rail-panel-surface")!;
  expect(surface.backgroundColor ?? null).toBeNull();
  expect(surface.borderWidths ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0]);
  expect(app.viewStyle("id:page-inset")!.borderWidths).toEqual([1, 1, 1, 1]);
  // Hovering docks the page against the panel: it shifts right and
  // narrows, its right edge and top staying put.
  const hoveredPage = app.layout("id:page-inset")!;
  expect(hoveredPage.x).toBe(hoveredPanel.x + hoveredPanel.width);
  expect(hoveredPage.y).toBe(initialPage.y);
  expect(hoveredPage.x + hoveredPage.width).toBe(
    initialPage.x + initialPage.width,
  );
  expect(hoveredPage.width).toBeLessThan(initialPage.width);

  await app.press("id:rail-panel-pin");
  const sidebar = app.layout("id:rail-panel")!;
  const dockedPage = app.layout("id:page-inset")!;
  expect(dockedPage.x).toBe(sidebar.x + sidebar.width);
  expect(dockedPage.y).toBe(initialPage.y);
  expect(dockedPage.x + dockedPage.width).toBe(
    initialPage.x + initialPage.width,
  );
  // Pinning keeps the same docked geometry the hover produced.
  expect(dockedPage).toEqual(hoveredPage);
  // The band spans the window; only the page docks against the panel.
  expect(app.layout("id:toolbar")!.width).toBeGreaterThan(dockedPage.x);

  await app.press("label:Close panel");
  // Closing slides back over ~380ms; wait for it to settle.
  await app.wait(500);
  expect(app.layout("id:page-inset")).toEqual(initialPage);
});

test("a narrow docked window keeps the address usable and groups extra actions", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    storage: { "surffish.rail": "true", "surffish.railwidth": "300" },
  });
  await app.setViewport(710, 460);
  expect(app.layout("id:address-wrap")!.width).toBeGreaterThanOrEqual(160);
  // The docked rail footer and the band both offer Settings; either opens it.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  expect(app.shows("label:Close settings")).toBe(true);
});

test("the omnibox searches, opens addresses and cancels edits", async () => {
  const app = await openWebTab();
  const input = "id:omnibox";

  await app.keyboard.press("mod+l");
  await app.keyboard.press("b");
  expect(app.value(input)).toBe("b");
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/redirect",
    title: "Redirected",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });
  expect(app.value(input)).toBe("b");
  await app.keyboard.press("escape");
  expect(app.value(input)).toBe("https://example.com/redirect");

  for (const [text, url] of [
    [
      "bramble browser & tabs",
      "https://duckduckgo.com/?q=bramble%20browser%20%26%20tabs",
    ],
    ["example.org/docs", "https://example.org/docs"],
    ["http://localhost:8080", "http://localhost:8080"],
  ]) {
    await app.clear(input);
    await app.type(input, text);
    await app.submit(input);
    expect(app.value(input)).toBe(url);
  }

  // Suggestions: the open tab matches "example"; ArrowDown moves the
  // highlight onto it and submit opens that suggestion.
  await app.keyboard.press("mod+l");
  await app.clear(input);
  await app.type(input, "example");
  expect(app.shows("id:omnibox-suggestions")).toBe(true);
  await app.keyboard.press("ArrowDown");
  await app.submit(input);
  expect(app.shows("id:omnibox-suggestions")).toBe(false);
  expect(app.value(input)).toBe("https://example.com/redirect");

  // A loading tab shows the progress bar; an audio event lights ♪ on it.
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/slow",
    title: "",
    loading: true,
    canGoBack: false,
    canGoForward: false,
  });
  expect(app.shows("id:load-progress")).toBe(true);
  // The bar is determinate: a higher load progress widens the fill.
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/slow",
    title: "",
    loading: true,
    canGoBack: false,
    canGoForward: false,
    progress: 0.25,
  });
  const narrow = app.layout("id:load-progress-fill")?.width ?? 0;
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/slow",
    title: "",
    loading: true,
    canGoBack: false,
    canGoForward: false,
    progress: 0.75,
  });
  const wide = app.layout("id:load-progress-fill")?.width ?? 0;
  expect(wide).toBeGreaterThan(narrow);
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/slow",
    title: "Slow",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });
  expect(app.shows("id:load-progress")).toBe(false);
  await app.nativeEvent("id:page-1", "audio", { playing: true });
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  expect(app.texts()).toContain("♪");

  await app.keyboard.press("mod+f");
  expect(app.shows("id:find-bar")).toBe(true);
  await app.type("id:find-input", "example");
  await app.submit("id:find-input");
  await app.press("label:Close find");
  expect(app.shows("id:find-bar")).toBe(false);
});

test("tab marks keep favicons and monograms underneath state badges", async () => {
  const app = await openWebTab();
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  expect(app.texts()).toContain("E");
  expect(app.shows("label:Close Org")).toBe(true);
  await app.nativeEvent("id:page-1", "favicon", {
    url: "https://example.org/icon.svg",
  });
  expect(app.shows("id:tab-favicon-1")).toBe(false);
  await app.nativeEvent("id:page-1", "favicon", {
    url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=",
  });
  expect(app.shows("id:tab-favicon-1")).toBe(true);
  await app.nativeEvent("id:page-1", "audio", { playing: true });
  expect(app.shows("id:tab-badge-1")).toBe(true);
  expect(app.shows("id:tab-favicon-1")).toBe(true);
  await app.nativeEvent("id:page-1", "favicon", { url: "" });
  expect(app.shows("id:tab-favicon-1")).toBe(false);
  await app.press("label:New tab");
  expect(app.shows("label:New tab")).toBe(true);
  expect(app.shows("label:Close Org")).toBe(false);
  await app.hover("label:Org");
  expect(app.shows("label:Close Org")).toBe(true);
});

test("New Tab rotates its credited offline photos while open", async () => {
  const app = await open("./App.tsx", { ...desktop, clock: { time: 0 } });
  await app.keyboard.press("mod+t");
  expect(app.shows("id:newtab-photo-fallback-forest-lake")).toBe(true);
  await app.clock!.fastForward(15 * 60 * 1000);
  expect(app.shows("id:newtab-photo-fallback-mountain-lake")).toBe(true);
  expect(app.texts()).toContain(
    "Tranquil mountain lake · Andrew Spencer · CC0 1.0",
  );
});

test("tabs switch and the shelf pops out without replacing the pages", async () => {
  const app = await openWebTab();
  const input = "id:omnibox";

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/read",
    title: "Reading",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });

  // Per-site ad control: the shield toggles blocking for this site's origin.
  expect(app.shows("label:Site ads blocked")).toBe(true);
  await app.press("id:site-ad-shield");
  expect(app.shows("label:Site ads allowed")).toBe(true);
  await app.press("id:site-ad-shield");
  expect(app.shows("label:Site ads blocked")).toBe(true);

  await app.press("label:New tab");
  expect(app.shows("id:newtab")).toBe(true);
  expect(app.value(input)).toBe("");

  expect(app.shows("id:vertical-tabs")).toBe(true);
  expect(app.shows("id:horizontal-tabs")).toBe(false);
  // The rail's panel is collapsed until hovered or pinned.
  expect(app.layout("id:rail-panel")?.width ?? 0).toBe(0);
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  expect(app.layout("id:rail-panel")?.width ?? 0).toBeGreaterThan(0);
  expect(app.layout("id:rail-panel")?.x).toBe(0);
  await app.press("id:rail-panel-pin");
  await app.press("label:Close panel");
  await app.wait(250);
  expect(app.layout("id:rail-panel")?.width ?? 0).toBe(0);
  // Move the pointer off the rail (fires leave) and back on (fires enter).
  await app.hover("id:omnibox");
  await app.wait(250);
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  expect(app.layout("id:rail-panel")?.width ?? 0).toBeGreaterThan(0);
  await app.press("label:Reading");
  expect(app.value(input)).toBe("https://example.com/read");
  // The page's creation URL tracks where the tab is: a remount (a wake,
  // a split, a mini window's return) reloads the current page, not the
  // one the tab was born on.
  expect(app.nativeProps("id:page-1")).toMatchObject({
    props: { initial: { url: "https://example.com/read" } },
  });

  await app.press("id:rail-panel-pin");
  expect(app.shows("id:horizontal-tabs")).toBe(false);
  expect(app.shows("id:page-1")).toBe(true);
  expect(app.shows("id:page-2")).toBe(false);

  // A failed load shows the recovery page; Retry clears it and reloads.
  await app.nativeEvent("id:page-1", "failed", {
    url: "https://example.com/read",
    message: "The network connection was lost.",
  });
  expect(app.shows("id:recovery-1")).toBe(true);
  await app.press("label:Retry");
  expect(app.shows("id:recovery-1")).toBe(false);

  // Reader mode toggles per tab, from the overflow menu.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Turn on reader mode");
  await app.press("id:toolbar-overflow");
  expect(app.menu()?.map((entry) => entry.label)).toContain(
    "Turn off reader mode",
  );
  await app.chooseMenuItem("Turn off reader mode");

  // Read aloud: a speech event flips the menu entry.
  await app.nativeEvent("id:page-1", "speech", { speaking: true });
  await app.press("id:toolbar-overflow");
  expect(app.menu()?.map((entry) => entry.label)).toContain(
    "Stop reading aloud",
  );
  await app.chooseMenuItem("Stop reading aloud");
  await app.nativeEvent("id:page-1", "speech", { speaking: false });

  // A saved screenshot lands in the downloads list.
  await app.nativeEvent("id:page-1", "screenshot", {
    saved: true,
    path: "/Users/x/Downloads/surffish-shot.png",
  });
  expect(app.shows("id:toolbar-overflow")).toBe(true);
  await app.press("id:shelf-toggle");
  await app.press("label:Segment downloads");
  expect(app.texts()).toContain("surffish-shot.png");

  // A camera/mic request shows the permission bar until answered.
  await app.nativeEvent("id:page-1", "permission", {
    id: 1,
    host: "example.com",
    kind: "camera",
  });
  expect(app.shows("id:permission-bar")).toBe(true);
  expect(app.texts()).toContain("example.com wants to use the camera");
  await app.press("label:Allow");
  expect(app.shows("id:permission-bar")).toBe(false);

  // Right-clicking Back opens the navigation-history menu.
  await app.nativeEvent("id:page-1", "history", {
    back: [
      { url: "https://example.com/a", title: "A" },
      { url: "https://example.com", title: "" },
    ],
    forward: [{ url: "https://example.com/b", title: "B" }],
  });
  await app.rightClick("label:Back");
  expect(app.menu()?.length).toBe(2);
  await app.chooseMenuItem("A");

  // The certificate panel shows the active tab's chain.
  await app.nativeEvent("id:page-1", "certificate", {
    url: "https://example.com/read",
    valid: true,
    chain: ["example.com", "Example Root CA"],
  });
  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "certificate");
  await app.submit("id:palette-input");
  expect(app.shows("id:certificate-panel")).toBe(true);
  expect(app.texts()).toContain("Example Root CA");
  await app.press("label:Close certificate");
  expect(app.shows("id:certificate-panel")).toBe(false);

  // Dragging a tab row onto another reorders the strip. (Glance off first
  // so the link request below becomes a real tab.) The rail is pinned open
  // here, so name the toolbar's gear: the footer's is `id:rail-settings`.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Glance setting");
  await app.press("label:Close settings");
  await app.nativeEvent("id:page-1", "openTab", {
    url: "https://example.org/x",
    active: false,
    request: 1,
  });
  // Reorder the rows in the panel.
  await app.drag("label:example.org/x >> nth=0", "label:Reading >> nth=0");
  const order = app.texts();
  expect(order.indexOf("example.org/x")).toBeLessThan(order.indexOf("Reading"));

  // The tab overview lists every tab; searching jumps to one.
  await app.keyboard.press("mod+shift+a");
  expect(app.shows("id:tab-overview")).toBe(true);
  expect(app.texts()).toContain("Reading");
  await app.type("id:overview-search", "org");
  await app.submit("id:overview-search");
  expect(app.shows("id:tab-overview")).toBe(false);
  expect(app.value(input)).toBe("https://example.org/x");

  // Pin: File → Pin Tab (mod+shift+p) turns the row into an icon-only item.
  await app.keyboard.press("mod+shift+p");
  expect(app.texts()).not.toContain("example.org/x");

  // Pin the active site to the rail (mod+shift+s); the collapsed rail then
  // shows it as a pinned-site cluster above the tab list.
  await app.keyboard.press("mod+shift+s");
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  await app.hover("id:omnibox");
  await app.wait(250);
  expect(app.shows("label:Pinned site https://example.org/x")).toBe(true);
});

test("two pinned sites collapse into a +N cluster that reveals the panel", async () => {
  const app = await open("./App.tsx", desktop);
  await app.type("id:omnibox", "https://example.org/x");
  await app.submit("id:omnibox");
  await app.wait(400);
  await app.keyboard.press("mod+shift+s");
  await app.type("id:omnibox", "https://example.net/y");
  await app.submit("id:omnibox");
  await app.wait(400);
  await app.keyboard.press("mod+shift+s");
  await app.hover("id:page-inset");
  await app.wait(400);
  // Collapsed: one mark plus a "+1" chip, not two stacked pin rows.
  expect(app.shows("id:rail-pin-cluster-more")).toBe(true);
  expect(app.texts()).toContain("+1");
  await app.press("id:rail-pin-cluster-more");
  await app.wait(250);
  expect(app.layout("id:rail-panel")!.width).toBeGreaterThan(0);
  expect(app.shows("label:Pinned site https://example.org/x")).toBe(true);
  expect(app.shows("label:Pinned site https://example.net/y")).toBe(true);
});

test("SSH reconnect uses the saved port at launch and can be disabled", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.sshtarget": '"nosuchhost.invalid"',
      "surffish.sshport": '"65536"',
      "surffish.sshreconnect": "true",
    },
  });
  await app.keyboard.press("mod+,");
  expect(app.texts()).toContain("Enter a port between 1 and 65535");
  await app.press("label:Reconnect SSH proxy on launch");
  expect(app.storage()["surffish.sshreconnect"]).toBe("false");
});

test("SSH reconnect starts a saved tunnel without pressing Start", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.sshtarget": '"nosuchhost.invalid"',
      "surffish.sshport": '"1081"',
      "surffish.sshlan": '"false"',
      "surffish.sshreconnect": "true",
    },
  });
  await app.keyboard.press("mod+,");
  expect(app.shows("label:Stop SSH proxy")).toBe(true);
  await app.press("label:Stop SSH proxy");
  expect(app.storage()["surffish.sshreconnect"]).toBe("false");
});

test("SSH Start and Stop remember the launch preference", async () => {
  const app = await open("./App.tsx", desktop);
  await app.keyboard.press("mod+,");
  await app.clear("label:SSH target");
  await app.type("label:SSH target", "nosuchhost.invalid");
  await app.press("label:Start SSH proxy");
  expect(app.storage()["surffish.sshreconnect"]).toBe("true");
  await app.press("label:Stop SSH proxy");
  expect(app.storage()["surffish.sshreconnect"]).toBe("false");
});

test("settings open and the SSH proxy validates its port", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  expect(app.shows("id:settings")).toBe(true);
  expect(app.texts()).toContain("Connection");

  await app.clear("label:SSH target");
  await app.type("label:SSH target", "nas");
  await app.clear("label:SOCKS port");
  await app.type("label:SOCKS port", "65536");
  await app.press("label:Start SSH proxy");
  expect(app.texts()).toContain("Enter a port between 1 and 65535");
  expect(app.storage()["surffish.sshreconnect"]).toBe("false");

  // Settings search filters rows; Privacy manages retention.
  await app.type("id:settings-search", "theme");
  expect(app.texts()).toContain("Theme");
  expect(app.texts()).not.toContain("Search engine");
  await app.clear("id:settings-search");
  await app.type("id:settings-search", "ssh");
  expect(app.texts()).toContain("SSH proxy");
  expect(app.texts()).not.toContain("Theme");
  await app.clear("id:settings-search");
  expect(app.texts()).toContain("History retention");
  await app.press("label:Retention 30d");
  // The ranged clear: "All time" with only history checked empties history.
  await app.type("id:settings-search", "clear browsing");
  await app.press("label:Clear range All time");
  await app.press("label:Clear selected browsing data");
  expect(app.storage()["surffish.history"] ?? "[]").toBe("[]");

  // Privacy's Notifications row asks for the system permission.
  await app.clear("id:settings-search");
  await app.type("id:settings-search", "notification");
  expect(app.texts()).toContain("Notifications");
  await app.press("label:Allow notifications");
  await app.clear("id:settings-search");

  // Section nav: a chip reveals its section (About, at the bottom, scrolls
  // up to the top of the pane).
  const beforeY = app.layout("id:section-about")?.y ?? 0;
  await app.press("label:Section About");
  await app.wait(350);
  const afterY = app.layout("id:section-about")?.y ?? 0;
  expect(afterY).toBeLessThan(beforeY);

  // Homepage + the toolbar's Home button: set a homepage, then Home opens it.
  await app.clear("label:Homepage");
  await app.type("label:Homepage", "https://surffish.test");
  await app.press("label:Close settings");
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Home");
  expect(app.value("id:omnibox")).toBe("https://surffish.test");

  // Clock format: 12-hour puts AM/PM on the New Tab clock.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Clock format 12-hour");
  await app.press("label:Close settings");
  await app.press("label:New tab");
  expect(app.shows("id:newtab")).toBe(true);
  expect(app.texts().some((text) => /AM|PM/.test(text))).toBe(true);
});

test("translate sends the page through Google Translate", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "translate");
  expect(app.texts()).toContain("Translate");
  await app.press("label:Translate page");
  expect(app.value("id:omnibox")).toBe(
    "https://translate.google.com/translate?sl=auto&tl=en&u=https%3A%2F%2Fexample.org%2F",
  );

  // The language picker retargets; the choice persists.
  expect(app.shows("id:page-1")).toBe(true);
  await app.keyboard.press("mod+,");
  await app.press("label:Translation language");
  await app.chooseMenuItem("Spanish");
  await app.press("label:Translate page");
  expect(app.value("id:omnibox")).toContain("tl=es");
});

test("the new tab clock scales with the clock size", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("label:New tab");
  const normal = app.layout("id:newtab-clock")?.height ?? 0;
  expect(normal).toBeGreaterThan(0);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Clock size 150%");
  await app.press("label:Close settings");
  const large = app.layout("id:newtab-clock")?.height ?? 0;
  expect(large).toBeGreaterThan(normal);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Clock size 50%");
  await app.press("label:Close settings");
  const small = app.layout("id:newtab-clock")?.height ?? 0;
  expect(small).toBeLessThan(normal);
});

test("ad rules can be managed", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "rules");
  expect(app.texts()).toContain("Ad rules");
  expect(
    app.texts().some((text) => text.startsWith("21 of 21 rules active")),
  ).toBe(true);
  await app.press("label:Manage ad rules");
  await app.press("label:Rule 1");
  expect(
    app.texts().some((text) => text.startsWith("20 of 21 rules active")),
  ).toBe(true);
});

test("the default browser row reports and offers to set", async () => {
  const app = await openWebTab();

  // The native side answers with the state (while the page is mounted).
  await app.nativeEvent("id:page-1", "defaultBrowser", { isDefault: true });
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "default browser");
  expect(app.texts()).toContain("Default browser");
  expect(app.texts()).toContain("Surffish opens links");
  await app.press("label:Make default browser");
});

test("the shelf and rail panels resize", async () => {
  const app = await open("./App.tsx", desktop);

  // The shelf: dragging its left edge widens the panel.
  await app.press("id:shelf-toggle");
  const before = app.layout("id:shelf-panel")?.width ?? 0;
  expect(before).toBeGreaterThan(0);
  await app.drag("id:shelf-resize", { x: -60 });
  const after = app.layout("id:shelf-panel")?.width ?? 0;
  expect(after).toBeGreaterThan(before);

  // The rail panel: dragging its right edge widens it too.
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  const railBefore = app.layout("id:rail-panel")?.width ?? 0;
  expect(railBefore).toBeGreaterThan(0);
  await app.drag("id:rail-resize", { x: 50 });
  const railAfter = app.layout("id:rail-panel")?.width ?? 0;
  expect(railAfter).toBeGreaterThan(railBefore);
});

test("links open in the glance sheet", async () => {
  const app = await openWebTab();

  // A new-window request opens the sheet over the page.
  await app.nativeEvent("id:page-1", "openTab", {
    url: "https://example.org/",
    active: true,
    request: 1,
  });
  expect(app.shows("id:glance")).toBe(true);
  await app.wait(120);
  expect(app.shows("id:glance-page")).toBe(true);
  expect(app.shows("id:glance-page")).toBe(true);

  // Esc closes it.
  await app.keyboard.press("escape");
  expect(app.shows("id:glance")).toBe(false);

  // Opening again and promoting makes a real tab.
  await app.nativeEvent("id:page-1", "openTab", {
    url: "https://example.org/",
    active: true,
    request: 2,
  });
  await app.press("label:Open as tab");
  expect(app.shows("id:glance")).toBe(false);
  expect(app.shows("id:page-2")).toBe(true);
});

test("the updates row checks for updates", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "updates");
  expect(app.texts()).toContain("Updates");
  expect(app.texts()).toContain("Automatic update checks");
  await app.press("label:Check for updates");
  // The check resolves: a development run has no update source, so the
  // row reports up to date.
  await app.waitUntil(() => !app.texts().includes("Checking…"), {
    timeout: 6000,
  });
  expect(app.texts()).toContain("Up to date");
});

test("automatic update checks toggle persists", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "automatic");
  expect(app.texts()).toContain("Automatic update checks");
  await app.press("label:Automatic update checks");
  expect(app.storage()["surffish.autoupdatechecks"]).toBe("false");
});

test("the rail speaker control sets a tab's volume", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/",
    title: "Example Domain",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.nativeEvent("id:page-1", "audio", { playing: true });
  // The speaker lives in the expanded rail panel: hover opens it, then
  // the menu sets the level (the origin resolved on navigation).
  await app.hover("id:vertical-tabs");
  await app.wait(500);
  await app.press("id:tab-volume-1");
  await app.chooseMenuItem("Volume: 50%");
  await app.wait(200);
  expect(app.texts()).toContain("Example Domain");
});

test("omnibox prerender loads a known page in a hidden tab and swaps it in on Enter", async () => {
  const app = await openWebTab();
  const input = "id:omnibox";
  // Hidden (display: none) views report no layout, so existence is read
  // from the layout tree, which flags hidden nodes.
  type TreeNode = { testID?: string | null; children?: TreeNode[] };
  const pageIds = (): string[] => {
    const out: string[] = [];
    const walk = (node: TreeNode) => {
      if (node.testID?.startsWith("page-")) out.push(node.testID);
      node.children?.forEach(walk);
    };
    app.layoutTree().forEach(walk);
    return out;
  };

  // Seed history while the first tab is active, then move it away so
  // the history entry is a suggestion rather than an open tab.
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Example Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.net/",
    title: "Example Net",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });
  // A New Tab page is the only eligible surface: a fresh WebView has no
  // Back history to restore into.
  await app.keyboard.press("mod+t");
  expect(app.shows("id:newtab")).toBe(true);

  const prerenderId = (): string | undefined =>
    pageIds().find((id) => id !== "page-inset" && id !== "page-1");

  await app.keyboard.press("mod+l");
  await app.type(input, "example.org");
  await app.wait(500);
  // The hidden prerender tab mounted but the New Tab page is still
  // showing.
  const firstPrerender = prerenderId();
  expect(firstPrerender).toBeTruthy();
  expect(app.shows("id:newtab")).toBe(true);

  // Clearing the draft drops the prerender.
  await app.clear(input);
  await app.wait(500);
  expect(prerenderId()).toBeUndefined();

  // Typing again prerenders again, and Enter swaps the loaded page in:
  // the New Tab page closes and the prerendered tab becomes active.
  await app.type(input, "example.org");
  await app.wait(500);
  const secondPrerender = prerenderId();
  expect(secondPrerender).toBeTruthy();
  await app.submit(input);
  await app.wait(200);
  expect(app.shows("id:newtab")).toBe(false);
  expect(app.layout(`id:${secondPrerender}`)).toBeTruthy();
  expect(app.value(input)).toBe("https://example.org/");
});

test("contextual toolbar buttons appear while they matter", async () => {
  const app = await openWebTab();

  // Downloads and mute are hidden by default; each rides the band
  // while its thing is happening (Electron's `auto` placement).
  expect(app.shows("id:toolbar-downloads")).toBe(false);
  expect(app.shows("id:toolbar-mute")).toBe(false);
  await app.nativeEvent("id:page-1", "audio", { playing: true });
  expect(app.shows("id:toolbar-mute")).toBe(true);
  await app.nativeEvent("id:page-1", "download", {
    id: 1,
    name: "file.zip",
    state: "downloading",
    path: "",
  });
  expect(app.shows("id:toolbar-downloads")).toBe(true);
  // A finished download stays for a minute, then the button drops
  // back to the overflow (asserted here only via the finished state).
  await app.nativeEvent("id:page-1", "download", {
    id: 1,
    name: "file.zip",
    state: "done",
    path: "/tmp/file.zip",
  });
  expect(app.shows("id:toolbar-downloads")).toBe(true);
});

test("extensions live in the toolbar and Settings, not the shelf", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-extensions");
  expect(app.menu()?.map((entry) => entry.label)).toContain(
    "Manage extensions…",
  );
  expect(app.shows("id:newtab")).toBe(true);
  await app.chooseMenuItem("Manage extensions…");
  expect(app.shows("id:section-extensions")).toBe(true);
  await app.press("label:Close settings");

  // The shelf has no Extensions segment any more.
  await app.press("id:shelf-toggle");
  expect(app.shows("label:Segment extensions")).toBe(false);
  expect(app.shows("label:Segment ai")).toBe(true);
  await app.press("label:Close shelf");

  // Settings → Extensions manages installs, updates and removal.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "extension");
  expect(app.shows("id:section-extensions")).toBe(true);
  expect(app.shows("id:load-extension")).toBe(true);
  expect(app.texts()).toContain("Check for updates");
  await app.press("label:Check for extension updates");
  expect(app.shows("id:extension-update-status")).toBe(true);
});

test("unpacked extension picker reports cancellation, errors and successful retry", async () => {
  let picks = 0;
  const app = await open("./App.tsx", {
    ...desktop,
    modules: {
      "surffish-nsh-native": {
        "WebExtensions.pick": () =>
          ++picks === 1 ? "" : "fixtures/webauthn-probe",
        "WebExtensions.load": () => {
          if (picks === 2) throw new Error("Missing manifest");
          return JSON.stringify({
            identifier: "webauthnprobe",
            name: "WebAuthn probe",
            version: "1.0",
            has_options_page: true,
          });
        },
      },
    },
  });
  await app.keyboard.press("mod+,");
  await app.type("id:settings-search", "extension");
  for (const message of [
    "Selection cancelled.",
    "Missing manifest",
    "WebAuthn probe loaded.",
  ]) {
    await app.press("id:load-extension");
    await app.waitUntil(() =>
      app.texts().some((text) => text.includes(message)),
    );
  }
});

test("the store install row rejects non-store input", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "chrome store");
  expect(app.shows("id:store-id-input")).toBe(true);
  expect(app.shows("id:install-from-store")).toBe(true);
  await app.type("id:store-id-input", "not a store link");
  await app.press("id:install-from-store");
  expect(app.texts()).toContain(
    "Paste a Firefox Add-ons link, Chrome Web Store link or 32-character Chrome ID.",
  );
});

test("extension stores open as web tabs and only listings offer installation", async () => {
  const app = await open("./App.tsx", desktop);
  await app.keyboard.press("mod+,");
  await app.type("id:settings-search", "browse store");
  await app.press("id:store-firefox");
  expect(app.value("id:omnibox")).toBe(
    "https://addons.mozilla.org/firefox/extensions/",
  );
  expect(app.shows("id:store-listing-install")).toBe(false);
  // The storefront can move into and out of a listing via pushState.
  await app.nativeEvent("id:page-2", "locationChange", {
    url: "https://addons.mozilla.org/en-US/firefox/addon/bramble/",
  });
  expect(app.shows("label:Add to Surffish")).toBe(true);
  await app.nativeEvent("id:page-2", "locationChange", {
    url: "https://addons.mozilla.org/en-US/firefox/search/?q=ublock",
  });
  expect(app.shows("id:store-listing")).toBe(false);
  await app.press("id:toolbar-extensions");
  await app.chooseMenuItem("Chrome Web Store");
  expect(app.value("id:omnibox")).toBe(
    "https://chromewebstore.google.com/category/extensions",
  );
  await app.nativeEvent("id:page-3", "locationChange", {
    url: "https://chromewebstore.google.com/detail/example/dabkegjlekdcmefifaolmdhnhdcplklo",
  });
  expect(app.shows("label:Add to Surffish")).toBe(true);
  await app.keyboard.press("mod+w");
  expect(app.shows("id:store-listing")).toBe(false);
});

test("a restored Firefox Bramble listing shows Add to Surffish above the web view", async () => {
  const url = "https://addons.mozilla.org/en-US/firefox/addon/bramble/";
  const app = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.installedExtensions": "[]",
      "surffish.session": JSON.stringify({
        tabs: [
          { page: "newtab", url: "" },
          { page: "web", url, title: "Bramble" },
        ],
        activeIndex: 1,
      }),
    },
  });
  await app.waitUntil(() => app.shows("label:Add to Surffish"));
  const button = app.layout("id:store-listing-install")!;
  const page = app.layout("id:page-inset")!;
  expect(button.height).toBeGreaterThan(0);
  expect(button.width).toBeGreaterThan(0);
  expect(button.y + button.height <= page.y).toBe(true);
});

test("existing listings offer management and lookalike domains have no installer", async () => {
  const app = await openWebTab({
    storage: {
      "surffish.installedExtensions": JSON.stringify([
        {
          identifier: "amo:reader@example.org",
          listing: "amo-slug:reader",
          name: "Reader",
          enabled: false,
          version: "1.0",
          sourcePath: "reader.zip",
        },
      ]),
    },
  });
  const visit = (url: string) =>
    app.nativeEvent("id:page-1", "navigation", {
      url,
      title: "Reader",
      loading: false,
      canGoBack: true,
      canGoForward: false,
    });
  await visit("https://addons.mozilla.org.example.org/firefox/addon/reader/");
  expect(app.shows("id:store-listing")).toBe(false);
  await visit("https://addons.mozilla.org/firefox/addon/reader/");
  expect(app.shows("label:Manage extension")).toBe(true);
  await app.press("id:store-listing-install");
  expect(app.shows("id:section-extensions")).toBe(true);
});

test("store links select their own source in Settings", async () => {
  const app = await open("./App.tsx", desktop);
  await app.keyboard.press("mod+,");
  await app.type("id:settings-search", "firefox");
  const input = "id:store-id-input";
  await app.type(
    input,
    "https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/?src=search",
  );
  expect(app.texts()).toContain("Install from Firefox");
  await app.clear(input);
  await app.type(
    input,
    "https://chromewebstore.google.com/detail/example/dabkegjlekdcmefifaolmdhnhdcplklo",
  );
  expect(app.texts()).toContain("Install from Chrome");
  await app.clear(input);
  await app.type(
    input,
    "https://addons.mozilla.org.example.org/firefox/addon/fake/",
  );
  await app.press("id:install-from-store");
  expect(app.texts()).toContain(
    "Paste a Firefox Add-ons link, Chrome Web Store link or 32-character Chrome ID.",
  );
});

test("the extensions menu still offers management when nothing is loaded", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "extension");
  await app.press("label:Remove Bramble");
  await app.press("label:Check for extension updates");
  await app.waitUntil(
    () =>
      app.texts().includes("No installed extensions with an update source."),
    { timeout: 5000 },
  );
  await app.press("label:Close settings");
  await app.press("id:toolbar-extensions");
  await app.chooseMenuItem("Manage extensions…");
  expect(app.shows("id:section-extensions")).toBe(true);
});

test("the update channel picker checks the beta channel with fallback", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "updates");
  await app.press("label:Update channel Beta");
  await app.press("label:Check for updates");
  // Dev runs resolve no update source; a beta check that rejects
  // (no declared channel) falls back to the default source.
  await app.waitUntil(() => !app.texts().includes("Checking…"), {
    timeout: 6000,
  });
  expect(app.texts()).toContain("Up to date");
});

test("the library exports", async () => {
  const app = await openWebTab();

  // The native side writes the JSON and reports where it landed (while
  // the page is mounted).
  await app.nativeEvent("id:page-1", "libraryExported", {
    path: "/Users/x/Downloads/surffish-library.json",
  });
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "library");
  expect(app.texts()).toContain("Library");
  await app.press("label:Export library");
  expect(
    app.texts().some((text) => text.includes("surffish-library.json")),
  ).toBe(true);
});

test("idle tabs sleep and wake", async () => {
  const app = await openWebTab({ clock: {} });

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("label:New tab");
  // Split shows both panes, so the slept tab's placeholder is on screen.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Open split view");

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Sleep tabs 5 minutes");
  await app.press("label:Close settings");

  // Six idle minutes: the idle tab's page unloads for its placeholder.
  await app.clock?.runFor(6 * 60_000);
  expect(app.texts()).toContain("Tab slept — select it to wake");

  // Selecting the slept tab wakes it: its page remounts.
  await app.hover("id:vertical-tabs");
  // The slide is timer-driven, so the fake clock must run it to settle.
  await app.clock?.runFor(500);
  await app.press("id:rail-panel-pin");
  await app.press("label:Org");
  expect(app.shows("id:page-1")).toBe(true);
});

test("spaces hold separate tab sets", async () => {
  const app = await openWebTab();
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // A new space starts with its own tab.
  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "new space");
  await app.submit("id:palette-input");
  expect(app.shows("label:Org")).toBe(false);
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "example.net");
  await app.submit("id:omnibox");
  await app.nativeEvent("id:page-2", "navigation", {
    url: "https://example.net/",
    title: "Net",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  expect(app.shows("label:Net")).toBe(true);

  // ⌘1 returns to the first space's tabs.
  await app.keyboard.press("mod+1");
  expect(app.shows("label:Org")).toBe(true);
  expect(app.shows("label:Net")).toBe(false);
});

test("a watched page notifies when it changes", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // Watch the page from the palette.
  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "watch this page");
  await app.submit("id:palette-input");

  // The first digest records silently; a later change notifies.
  await app.nativeEvent("id:page-1", "pageDigest", { digest: "100|Org" });
  await app.nativeEvent("id:page-1", "pageDigest", { digest: "150|Org" });

  // The toggle now offers to stop watching.
  await app.keyboard.press("mod+k");
  expect(app.texts()).toContain("Stop watching this page");
});

test("a tab mutes its media", async () => {
  const app = await open("./App.tsx", desktop);

  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "mute this tab");
  await app.submit("id:palette-input");
  await app.keyboard.press("mod+k");
  expect(app.texts()).toContain("Unmute this tab");
});

test("the star in the address bar bookmarks the active tab", async () => {
  const app = await openWebTab();

  await app.press("id:shelf-toggle");
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBeGreaterThan(0);
  // The shelf opens on AI; extensions live in the toolbar and Settings.
  expect(app.texts()).toContain(
    "Ask the local AI — it answers through an OpenAI-compatible server you point Settings at.",
  );
  await app.press("label:Segment notes");
  expect(app.shows("id:notes-input")).toBe(true);
  await app.press("label:Segment bookmarks");
  expect(app.texts()).toContain(
    "No bookmarks yet — use the star in the address bar.",
  );
  await app.press("label:Segment downloads");
  expect(app.texts()).toContain("No downloads yet.");
  await app.nativeEvent("id:page-1", "download", {
    id: 1,
    name: "surffish.dmg",
    state: "done",
    path: "/Users/x/Downloads/surffish.dmg",
  });
  expect(app.texts()).toContain("surffish.dmg");

  // A downloading item can be cancelled.
  await app.nativeEvent("id:page-1", "download", {
    id: 2,
    name: "big.iso",
    state: "downloading",
    path: "",
  });
  expect(app.texts()).toContain("downloading…");
  // Progress events update the item's percentage.
  await app.nativeEvent("id:page-1", "downloadProgress", {
    id: 2,
    progress: 0.42,
  });
  expect(app.texts()).toContain("downloading… 42%");
  await app.press("id:cancel-download-2");
  expect(app.texts()).toContain("cancelled");
  await app.press("label:Close shelf");
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBe(0);

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("id:toolbar-bookmark");
  await app.press("id:toolbar-bookmark");
  // Bookmarking again shows the page as a New Tab quick link.
  await app.press("id:toolbar-bookmark");
  await app.press("label:New tab");
  expect(app.shows("id:newtab")).toBe(true);
  // Site names are off by default (Electron parity); the bookmark is
  // stored and its tile renders as an icon.
  expect(app.storage()["surffish.bookmarks"]).toContain("example.org");
  // The New Tab footer carries the weather line and a world clock.
  expect(app.texts().some((text) => text.startsWith("Tokyo"))).toBe(true);

  // The bookmark bar (mod+shift+b) lists bookmarks as chips.
  await app.keyboard.press("mod+shift+b");
  expect(app.shows("id:bookmark-bar")).toBe(true);
  await app.press("label:Bookmark Org");
  expect(app.value("id:omnibox")).toBe("https://example.org/");

  // The command palette (mod+k) filters and runs a command.
  await app.keyboard.press("mod+k");
  expect(app.shows("id:command-palette")).toBe(true);
  await app.type("id:palette-input", "toggle shelf");
  expect(app.texts()).toContain("Toggle shelf");
  await app.submit("id:palette-input");
  expect(app.shows("id:command-palette")).toBe(false);
});

test("bookmark folders group the shelf's bookmarks", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  // Pin the tab so the strip shows an icon only — "Org" then appears solely
  // in the shelf, keeping the ordering assertions unambiguous.
  await app.keyboard.press("mod+shift+p");
  await app.press("label:Bookmark this tab");

  await app.press("id:shelf-toggle");
  await app.press("label:Segment bookmarks");
  await app.press("id:new-bookmark-folder");
  const before = app.texts();
  expect(before).toContain("Folder 1");
  // The bookmark sits at top level, above the (empty) folder.
  expect(before.indexOf("Org")).toBeLessThan(before.indexOf("Folder 1"));

  await app.rightClick("label:Open Org");
  await app.chooseMenuItem("Move to Folder 1");
  const after = app.texts();
  expect(after.indexOf("Folder 1")).toBeLessThan(after.indexOf("Org"));
});

test("bookmark bar folders open as menus", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("label:Bookmark this tab");

  // ⌘⇧B reveals the bar; the bookmark sits as a root chip.
  await app.keyboard.press("mod+shift+b");
  expect(app.shows("label:Bookmark Org")).toBe(true);

  // Move it into a new folder via the shelf's context menu.
  await app.press("id:shelf-toggle");
  await app.press("label:Segment bookmarks");
  await app.press("id:new-bookmark-folder");
  await app.rightClick("label:Open Org");
  await app.chooseMenuItem("Move to Folder 1");
  expect(app.shows("label:Bookmark Org")).toBe(false);
  expect(app.shows("label:Folder Folder 1")).toBe(true);

  // The folder chip opens its bookmarks.
  await app.press("label:Folder Folder 1");
  const labels = app.menu()?.map((entry) => entry.label) ?? [];
  expect(labels).toContain("Open Org");
  await app.chooseMenuItem("Open Org");
});

test("history groups by host in the shelf", async () => {
  const app = await openWebTab();

  // Visit two pages on example.org, then one on example.com.
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/a",
    title: "A",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/b",
    title: "B",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/c",
    title: "C",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });

  await app.press("id:shelf-toggle");
  await app.press("label:Segment history");
  const texts = app.texts();
  // Both hosts render as group headers (a flat list would show only titles).
  expect(texts).toContain("example.com");
  expect(texts).toContain("example.org");
  // The most recent host comes first.
  expect(texts.indexOf("example.com")).toBeLessThan(
    texts.indexOf("example.org"),
  );
});

test("tabs can be grouped by colour", async () => {
  const app = await openWebTab();
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // Right-clicking the tab offers the group palette.
  await app.rightClick("label:Org");
  const labels = app.menu()?.map((entry) => entry.label) ?? [];
  expect(labels).toContain("Group > Blue");
  expect(labels).toContain("Group > No group");
  await app.chooseMenuItem("Group > Blue");

  // Re-opening shows the chosen colour checked.
  await app.rightClick("label:Org");
  const chosen = app.menu()?.find((entry) => entry.label === "Group > Blue ✓");
  expect(chosen).toBeTruthy();
});

test("a grouped tab draws a header that collapses and expands it", async () => {
  const app = await openWebTab();
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.rightClick("label:Org");
  await app.chooseMenuItem("Group > Blue");

  // The run leads with a header naming the colour; the group persists.
  expect(app.texts()).toContain("Blue group");
  const stored = JSON.parse(app.storage()["surffish.tabgroups"] ?? "{}");
  expect(
    Object.values(stored).some((group: any) => group.color === "#3b82f6"),
  ).toBe(true);

  const groupHeader = (): string | undefined => {
    let found: string | undefined;
    const walk = (node: any) => {
      if (
        typeof node.testID === "string" &&
        node.testID.startsWith("tab-group-")
      )
        found = node.testID;
      (node.children ?? []).forEach(walk);
    };
    app.layoutTree().forEach(walk);
    return found;
  };
  const header = groupHeader();
  expect(header).toBeTruthy();

  // Collapsing hides the member row; pressing again reveals it.
  await app.press(`id:${header}`);
  expect(app.shows("label:Org")).toBe(false);
  await app.press(`id:${header}`);
  expect(app.shows("label:Org")).toBe(true);
});

test("tabs can be archived and restored", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // Archive the active tab (mod+shift+e): it leaves the strip.
  await app.keyboard.press("mod+shift+e");
  expect(app.shows("label:Org")).toBe(false);

  // The overview lists it under ARCHIVED; restoring brings it back.
  await app.keyboard.press("mod+shift+a");
  expect(app.shows("id:tab-overview")).toBe(true);
  expect(app.texts()).toContain("ARCHIVED");
  expect(app.texts()).toContain("Org");
  await app.press("label:Restore Org");
  expect(app.shows("id:tab-overview")).toBe(false);
  expect(app.value("id:omnibox")).toBe("https://example.org/");
});

test("split view toggles two panes", async () => {
  const app = await open("./App.tsx", desktop);

  // A second tab gives the split a partner.
  await app.press("label:New tab");
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Open split view");
  await app.press("id:toolbar-overflow");
  expect(app.menu()?.map((entry) => entry.label)).toContain("Close split view");
  await app.chooseMenuItem("Close split view");
  await app.press("id:toolbar-overflow");
  expect(app.menu()?.map((entry) => entry.label)).toContain("Open split view");
});

test("the rail footer reaches the archive, settings and quit", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // Pin the panel open and reach its footer.
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  // The rail sits flush with the window's left edge.
  expect(app.layout("id:vertical-tabs")?.x ?? -1).toBe(0);
  expect(app.layout("id:rail-panel")?.width ?? 0).toBeGreaterThan(0);
  await app.press("id:rail-archive-toggle");
  expect(app.shows("label:Hide archived tabs")).toBe(true);
  expect(app.texts()).toContain("No archived tabs");
  expect(app.shows("label:Quit Surffish")).toBe(true);

  // Archiving the active tab lists it in the rail; restoring brings it back.
  await app.keyboard.press("mod+shift+e");
  expect(app.shows("label:Org")).toBe(false);
  await app.press("label:Restore Org");
  expect(app.shows("label:Org")).toBe(true);

  // The footer's space switcher lists the spaces.
  await app.press("id:rail-space");
  const spaceLabels = app.menu()?.map((entry) => entry.label) ?? [];
  expect(spaceLabels).toContain("Space 1 ✓");
  expect(spaceLabels).toContain("New space");
  await app.chooseMenuItem("New space");
  expect(app.shows("label:Org")).toBe(false);

  // Settings is a tab and leaves the rail available.
  await app.press("id:rail-settings");
  expect(app.shows("id:settings")).toBe(true);
});

test("the shelf's AI echoes a prompt", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:shelf-toggle");
  await app.press("label:Segment ai");
  await app.type("id:ai-input", "hello");
  await app.press("label:Send AI message");
  const texts = app.texts();
  expect(texts).toContain("hello");
  expect(texts.some((text) => text.includes('You said "hello"'))).toBe(true);
});

test("a tab pops out to a mini window and returns", async () => {
  const app = await openWebTab();
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // Pop the tab out from the palette.
  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "pop out");
  await app.submit("id:palette-input");
  // The strip loses it; a mini window of its own shows it.
  expect(app.shows("label:Org")).toBe(false);
  expect(app.windowIds()).toContain("mini-1");
  expect(app.shows("id:mini-return")).toBe(true);
  expect(app.texts()).toContain("Org");

  // Returning hands it back to the strip.
  await app.press("id:mini-return");
  expect(app.shows("label:Org")).toBe(true);
  expect(app.windowIds()).not.toContain("mini-1");
});

test("the feeds panel fetches and opens a feed", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    network: {
      "GET https://example.org/feed.xml": {
        body: `<?xml version="1.0"?><rss version="2.0"><channel><title>Example Feed</title><item><title>First post</title><link>https://example.org/first</link><description>About the first post</description></item></channel></rss>`,
      },
    },
  });

  await app.press("id:shelf-toggle");
  await app.press("label:Segment feeds");
  await app.type("id:feed-input", "https://example.org/feed.xml");
  await app.press("id:feed-add");
  await app.waitUntil(() => app.texts().includes("First post"));
  expect(app.texts()).toContain("Example Feed (1 unread)");

  // Opening the item opens its link in a new tab.
  await app.press("label:First post");
  expect(app.shows("id:page-2")).toBe(true);
});

test("ad-block subscriptions parse a filter list and recompile", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    network: {
      "GET https://example.org/easylist.txt": {
        body: "! comment\n||ads.example.com^\n||tracker.example.net/banner^$third-party\n##.ad-banner\n@@||allowed.example.com^\n",
      },
    },
  });
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "ad rules");
  await app.press("label:Manage ad rules");
  await app.type(
    "id:ad-subscription-input",
    "https://example.org/easylist.txt",
  );
  await app.press("label:Add ad-block subscription");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("easylist.txt (4 rules)")),
  );
});

test("quick unlock enrolls for one session and expires on rejection", async () => {
  const identifier = "bramble-extension-vault-stable";
  const calls: string[] = [];
  const app = await open("./App.tsx", {
    ...desktop,
    modules: {
      "surffish-nsh-native": {
        "WebExtensions.list": () =>
          JSON.stringify([
            {
              identifier,
              name: "Bramble",
              version: "1",
              hosts: [],
              permissions: [],
              has_popup: true,
            },
          ]),
        "WebExtensions.brambleUnlock": (enroll: boolean, only: boolean) => {
          calls.push(String(enroll) + "/" + String(only));
          return enroll ? "armed" : "expired";
        },
      },
    },
  });
  await app.keyboard.press("mod+,");
  await app.type("id:settings-search", "quick unlock");
  await app.waitUntil(() => app.shows("id:quick-unlock-setup"));
  expect(app.shows("id:toolbar-unlock-bramble")).toBe(false);
  await app.press("id:quick-unlock-setup");
  await app.waitUntil(() => app.shows("id:toolbar-unlock-bramble"));
  await app.press("id:toolbar-unlock-bramble");
  await app.waitUntil(() => !app.shows("id:toolbar-unlock-bramble"));
  expect(calls.join(",")).toBe("true/true,false/true");
});

test("omnibox keywords route to their engine", async () => {
  const app = await open("./App.tsx", desktop);
  const input = "id:omnibox";
  await app.keyboard.press("mod+l");

  // A default keyword routes the query to its engine.
  await app.clear(input);
  await app.type(input, "gh surffish");
  await app.submit(input);
  expect(app.value(input)).toBe("https://github.com/search?q=surffish");

  // A !bang works anywhere in the query; a bare bang opens the engine's home.
  await app.clear(input);
  await app.type(input, "surffish !gh");
  await app.submit(input);
  expect(app.value(input)).toBe("https://github.com/search?q=surffish");
  await app.clear(input);
  await app.type(input, "!gh");
  await app.submit(input);
  expect(app.value(input)).toBe("https://github.com/");

  // Settings adds a keyword; it routes, and removing it stops routing.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:keyword-input", "sf");
  await app.type("id:keyword-name-input", "Surffish");
  await app.type(
    "id:keyword-template-input",
    "https://surffish.test/search?q=%s",
  );
  await app.press("id:keyword-add");
  await app.press("label:Close settings");
  await app.clear(input);
  await app.type(input, "sf tabs");
  await app.submit(input);
  expect(app.value(input)).toBe("https://surffish.test/search?q=tabs");

  // The form validates: a template without %s is refused.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:keyword-input", "bad");
  await app.type("id:keyword-name-input", "Bad");
  await app.type("id:keyword-template-input", "https://example.com/search");
  await app.press("id:keyword-add");
  expect(app.texts()).toContain(
    "The URL must contain %s where the search terms go.",
  );
  await app.press("label:Close settings");
  await app.clear(input);
  await app.type(input, "bad tabs");
  await app.submit(input);
  expect(app.value(input)).toBe("https://duckduckgo.com/?q=bad%20tabs");

  // Removing a keyword drops it from the list.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Remove keyword sf");
  await app.press("label:Close settings");
  await app.clear(input);
  await app.type(input, "sf tabs");
  await app.submit(input);
  expect(app.value(input)).toBe("https://duckduckgo.com/?q=sf%20tabs");
});

test("https-only mode upgrades http navigations", async () => {
  const app = await open("./App.tsx", desktop);
  const input = "id:omnibox";
  await app.keyboard.press("mod+l");

  // The Settings row toggles the mode.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:HTTPS-only setting");
  await app.press("label:Close settings");

  // An http:// navigation loads its https:// twin.
  await app.clear(input);
  await app.type(input, "http://example.com");
  await app.submit(input);
  expect(app.value(input)).toBe("https://example.com");

  // Local hosts and explicit ports stay http.
  await app.clear(input);
  await app.type(input, "http://localhost:8371");
  await app.submit(input);
  expect(app.value(input)).toBe("http://localhost:8371");

  // A failed https site opts out per site: Continue to HTTP remembers it.
  await app.nativeEvent("id:page-1", "failed", {
    url: "https://example.org",
    message: "The server could not be reached.",
  });
  expect(app.shows("id:recovery-1")).toBe(true);
  await app.press("label:Continue to HTTP");
  expect(app.value(input)).toBe("http://example.org");

  // The exception sticks: later http navigations to that host stay http,
  // while a host without an exception still upgrades.
  await app.clear(input);
  await app.type(input, "http://example.org");
  await app.submit(input);
  expect(app.value(input)).toBe("http://example.org");
  await app.clear(input);
  await app.type(input, "http://example.net");
  await app.submit(input);
  expect(app.value(input)).toBe("https://example.net");
});

test("tracking parameters are stripped from stored links", async () => {
  const app = await openWebTab();
  const input = "id:omnibox";
  await app.keyboard.press("mod+l");

  // A tracked navigation: the omnibox shows the clean link.
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/a?utm_source=x&fbclid=1&q=keep",
    title: "Tracked",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  expect(app.value(input)).toBe("https://example.org/a?q=keep");

  // History stores the clean link: opening the entry loads it.
  await app.press("id:shelf-toggle");
  await app.press("label:Segment history");
  await app.press("label:Open Tracked");
  await app.keyboard.press("mod+l");
  expect(app.value(input)).toBe("https://example.org/a?q=keep");
  await app.press("label:Close shelf");

  // The bookmark stores the clean link too: the bar's chip opens it.
  await app.press("label:Bookmark this tab");
  await app.keyboard.press("mod+shift+b");
  expect(app.shows("label:Bookmark Tracked")).toBe(true);
  await app.press("label:Bookmark Tracked");
  expect(app.value(input)).toBe("https://example.org/a?q=keep");

  // The tab overview shows the clean link.
  await app.keyboard.press("mod+shift+a");
  expect(app.texts()).toContain("https://example.org/a?q=keep");
});

test("toolbar buttons hide, reorder and persist", async () => {
  const app = await open("./App.tsx", desktop);

  // Defaults: the band keeps only back/forward/reload and
  // shield/settings (the star lives in the address pill); everything
  // else waits in the ⋯ overflow menu or Settings → Toolbar.
  expect(app.shows("id:toolbar-home")).toBe(false);
  expect(app.shows("id:toolbar-back")).toBe(true);
  expect(app.shows("id:toolbar-overflow")).toBe(true);
  expect(app.shows("id:toolbar-reading")).toBe(false);
  expect(app.shows("id:toolbar-mute")).toBe(false);
  // The shelf toggle is its own band button by default.
  expect(app.shows("id:shelf-toggle")).toBe(true);

  const storedNav = (): string[] => {
    try {
      return (
        (JSON.parse(app.storage()["surffish.toolbar"] ?? "{}").nav as
          string[] | undefined) ?? []
      );
    } catch {
      return [];
    }
  };
  const storedHidden = (): string[] => {
    try {
      return (
        (JSON.parse(app.storage()["surffish.toolbar"] ?? "{}").hidden as
          string[] | undefined) ?? []
      );
    } catch {
      return [];
    }
  };

  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "toolbar");
  expect(app.texts()).toContain("NAVIGATION");

  // Home starts hidden; showing it puts it back in its slot (between
  // Reload and Reader), hiding it takes it off the band again.
  await app.press("id:toolbar-hide-home");
  expect(app.shows("id:toolbar-home")).toBe(true);
  await app.press("id:toolbar-hide-home");
  expect(app.shows("id:toolbar-home")).toBe(false);

  // Reordering moves the band's button: Forward lands past Reload.
  await app.press("id:toolbar-right-forward");
  await app.waitUntil(() => {
    const nav = storedNav();
    return nav.length > 0 && nav.indexOf("forward") > nav.indexOf("reload");
  });
  expect(app.layout("id:toolbar-forward")!.x).toBeGreaterThan(
    app.layout("id:toolbar-reload")!.x,
  );

  // Reset restores the defaults.
  await app.press("id:toolbar-reset");
  await app.waitUntil(() => {
    const nav = storedNav();
    return nav[0] === "back" && nav[1] === "forward" && nav[2] === "reload";
  });
  expect(storedHidden()).toEqual([
    "home",
    "reader",
    "speak",
    "screenshot",
    "reading",
    "mute",
    "history",
    "downloads",
    "split",
    "settings",
  ]);

  // The reset defaults already hide Home; close Settings and reopen the
  // app to confirm the stored layout applies on hydration.
  await app.press("label:Close settings");
  expect(app.shows("id:toolbar-home")).toBe(false);

  const app2 = await open("./App.tsx", {
    ...desktop,
    storage: { "surffish.toolbar": app.storage()["surffish.toolbar"] ?? "{}" },
  });
  expect(app2.shows("id:toolbar-home")).toBe(false);
  expect(app2.shows("id:toolbar-reload")).toBe(true);
});

test("a hidden toolbar button can be shown, used and right-click managed", async () => {
  const app = await open("./App.tsx", desktop);

  // Show the Reading list button from Settings; pressing it opens the
  // shelf on the reading segment.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "toolbar");
  await app.press("id:toolbar-hide-reading");
  expect(app.shows("id:toolbar-reading")).toBe(true);
  await app.press("label:Close settings");
  await app.press("id:toolbar-reading");
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBeGreaterThan(0);
  expect(app.texts()).toContain("Reading");

  // Right-clicking a toolbar button offers the layout's items; hiding it
  // there takes it off the band.
  await app.rightClick("id:toolbar-reading");
  const menu = app.menu()?.map((entry) => entry.label) ?? [];
  expect(menu).toContain("Hide Reading list");
  expect(menu).toContain("Move left");
  await app.chooseMenuItem("Hide Reading list");
  expect(app.shows("id:toolbar-reading")).toBe(false);

  // The settings row shows it again.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "toolbar");
  await app.press("id:toolbar-hide-reading");
  expect(app.shows("id:toolbar-reading")).toBe(true);
});

test("the diagnostics section reports the frame's state", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.nativeEvent("id:page-1", "audio", { playing: true });
  await app.nativeEvent("id:page-1", "download", {
    id: 1,
    name: "surffish.dmg",
    state: "done",
    path: "/Users/x/Downloads/surffish.dmg",
  });

  // The palette reaches it; Settings opens on its Diagnostics section.
  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "diagnostics");
  await app.submit("id:palette-input");
  expect(app.shows("id:settings")).toBe(true);

  await app.type("id:settings-search", "diagnostics");
  expect(app.texts()).toContain("Diagnostics");
  const texts = app.texts();
  // The app's build info…
  expect(texts.some((text) => text.includes("Surffish NSH"))).toBe(true);
  // …the tab count and per-tab state (the audio mark rides the tab's row)…
  expect(
    texts.some((text) =>
      text.startsWith(
        "Tabs · 1 tab · 0 loading · 1 playing · 0 pinned · 0 slept",
      ),
    ),
  ).toBe(true);
  expect(texts).toContain("Org");
  expect(
    texts.some(
      (text) => text.includes("https://example.org/") && text.includes("♪"),
    ),
  ).toBe(true);
  // …and the frame's own signals.
  expect(texts.some((text) => text.startsWith("Connection · SSH proxy"))).toBe(
    true,
  );
  expect(
    texts.some(
      (text) =>
        text.includes("rules active") && text.includes("per-site exceptions"),
    ),
  ).toBe(true);
  expect(
    texts.some((text) =>
      text.startsWith("Downloads · 1 · 0 in flight · 1 done · 0 failed"),
    ),
  ).toBe(true);
  expect(
    texts.some((text) =>
      text.startsWith("Library · 0 bookmarks (0 folders) · 1 history entries"),
    ),
  ).toBe(true);
  expect(
    texts.some((text) =>
      text.startsWith("Feeds & watchers · 0 feeds (0 items) · 0 watched pages"),
    ),
  ).toBe(true);
  expect(
    texts.some((text) =>
      text.startsWith("Spaces · 1 · the active one is Space 1"),
    ),
  ).toBe(true);

  // Shift+Esc reaches it from anywhere (Electron's task manager shortcut).
  await app.press("label:Close settings");
  expect(app.shows("id:settings")).toBe(false);
  await app.keyboard.press("shift+escape");
  expect(app.shows("id:settings")).toBe(true);
});

test("a crashed tab shows its recovery surface and reloads", async () => {
  const app = await openWebTab({ clock: {} });

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });

  // The content process dies: the tab is marked crashed and the recovery
  // surface covers its page area — the page's title, the reason, Reload,
  // and Go back while the tab has a history to go back to.
  await app.nativeEvent("id:page-1", "crashed", { reason: "crashed" });
  expect(app.shows("id:crash-1")).toBe(true);
  const texts = app.texts();
  expect(texts).toContain("This page crashed");
  expect(texts).toContain("It stopped because the page crashed.");
  expect(texts).toContain("Org");
  expect(app.shows("id:crash-back-1")).toBe(true);
  expect(app.shows("id:crash-reload-1")).toBe(true);

  // Go back ends the crash: the tab jumps into its own history.
  await app.press("id:crash-back-1");
  expect(app.shows("id:crash-1")).toBe(false);

  // So does the crash screen's Reload.
  await app.nativeEvent("id:page-1", "crashed", { reason: "crashed" });
  expect(app.shows("id:crash-1")).toBe(true);
  await app.press("id:crash-reload-1");
  expect(app.shows("id:crash-1")).toBe(false);

  // A navigation commit clears the crash on its own — a reload's first act.
  await app.nativeEvent("id:page-1", "crashed", { reason: "crashed" });
  expect(app.shows("id:crash-1")).toBe(true);
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: true,
    canGoBack: true,
    canGoForward: false,
  });
  expect(app.shows("id:crash-1")).toBe(false);

  // The diagnostics summary counts the crashed tab, and its row is marked.
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });
  await app.nativeEvent("id:page-1", "crashed", { reason: "crashed" });
  await app.keyboard.press("shift+escape");
  await app.type("id:settings-search", "diagnostics");
  const diagnosticTexts = app.texts();
  expect(
    diagnosticTexts.some((text) =>
      text.startsWith(
        "Tabs · 1 tab · 0 loading · 0 playing · 0 pinned · 0 slept · 1 crashed",
      ),
    ),
  ).toBe(true);
  expect(
    diagnosticTexts.some((text) => text.includes("active · crashed")),
  ).toBe(true);
});

test("a crashed tab reloaded on activation is capped", async () => {
  const app = await openWebTab({ clock: {} });
  await app.hover("id:vertical-tabs");
  // The slide is timer-driven, so the fake clock must run it to settle.
  await app.clock?.runFor(500);
  await app.press("id:rail-panel-pin");

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  // A second web tab to switch between (the cap's auto-reloads fire on
  // activation, so the tab must be selectable twice).
  await app.press("label:New tab");
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "example.net");
  await app.submit("id:omnibox");
  await app.nativeEvent("id:page-2", "navigation", {
    url: "https://example.net/",
    title: "Two",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("label:Org");

  const crashAndActivate = async (): Promise<boolean> => {
    await app.nativeEvent("id:page-1", "crashed", { reason: "crashed" });
    await app.press("label:Two");
    await app.press("label:Org");
    return app.shows("id:crash-1");
  };

  // Reactivating a crashed tab auto-reloads it — twice inside the window…
  expect(await crashAndActivate()).toBe(false);
  expect(await crashAndActivate()).toBe(false);
  // …then the cap holds: the crash screen stays, saying the frame stopped
  // retrying on its own.
  expect(await crashAndActivate()).toBe(true);
  expect(
    app
      .texts()
      .some((text) =>
        text.includes("It kept crashing when it reloaded, so Surffish"),
      ),
  ).toBe(true);

  // Past the window, the auto-reload is allowed again.
  await app.clock?.runFor(61_000);
  expect(await crashAndActivate()).toBe(false);
});

test("a slept tab's wake snapshot restores on waking", async () => {
  const app = await openWebTab({ clock: {} });
  const session = (): string => app.storage()["surffish.session"] ?? "";

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // Leaving the tab asks the native side for its scroll and form state;
  // the answer is a wakeState event, and it rides the session store.
  await app.nativeEvent("id:page-1", "wakeState", {
    url: "https://example.org/",
    state: { x: 0, y: 640, fields: [{ key: "q", value: "surffish" }] },
  });
  expect(session()).toContain("640");
  expect(session()).toContain("surffish");

  // A snapshot whose page is not the one loading is kept for later…
  await app.nativeEvent("id:page-1", "wakeState", {
    url: "https://other.example/",
    state: { x: 0, y: 320, fields: [] },
  });
  expect(session()).toContain("320");
  expect(session()).not.toContain("640");
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  expect(session()).toContain("320");

  // …and the matching one applies on the finished load, then drops (a
  // snapshot is shown once).
  await app.nativeEvent("id:page-1", "wakeState", {
    url: "https://example.org/",
    state: { x: 0, y: 640, fields: [{ key: "q", value: "surffish" }] },
  });

  // A second tab sends page-1 off screen (its capture is native-side); the
  // split shows both panes, so the slept tab's placeholder stays visible.
  await app.press("label:New tab");
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Open split view");
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Sleep tabs 5 minutes");
  await app.press("label:Close settings");
  await app.clock?.runFor(6 * 60_000);
  expect(app.texts()).toContain("Tab slept — select it to wake");
  await app.hover("id:vertical-tabs");
  // The slide is timer-driven, so the fake clock must run it to settle.
  await app.clock?.runFor(500);
  await app.press("id:rail-panel-pin");

  // Selecting the slept tab wakes it; its first finished load restores the
  // snapshot and consumes it.
  await app.press("label:Org");
  expect(app.shows("id:page-1")).toBe(true);
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  expect(session()).not.toContain("640");

  // The snapshot survives a restart through the session store: another app
  // instance restores it under the pristine tab's id — the restored list
  // replaces the default New Tab tab — and its first finished load
  // consumes it too.
  await app.nativeEvent("id:page-1", "wakeState", {
    url: "https://example.org/",
    state: { x: 0, y: 1280, fields: [] },
  });
  expect(session()).toContain("1280");
  const app2 = await open("./App.tsx", {
    ...desktop,
    storage: { "surffish.session": session() },
  });
  await app2.waitUntil(() => app2.shows("id:page-1"), { timeout: 6000 });
  await app2.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app2.waitUntil(
    () => !(app2.storage()["surffish.session"] ?? "").includes("1280"),
    { timeout: 6000 },
  );
});

test("external app links route to the OS under their scheme's policy", async () => {
  const app = await openWebTab();
  const input = "id:omnibox";
  await app.keyboard.press("mod+l");

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // A page's mail link: a communication scheme opens without asking.
  await app.nativeEvent("id:page-1", "externalLink", {
    url: "mailto:hi@example.org",
    scheme: "mailto",
  });
  expect(app.openedUrls()).toEqual(["mailto:hi@example.org"]);

  // A typed scheme opens too — typed input is the consent — and the tab
  // stays where it is.
  await app.clear(input);
  await app.type(input, "tel:+15551234567");
  await app.submit(input);
  expect(app.openedUrls()).toEqual([
    "mailto:hi@example.org",
    "tel:+15551234567",
  ]);
  expect(app.value(input)).toBe("https://example.org/");

  // A blocked scheme (ftp) never opens.
  await app.nativeEvent("id:page-1", "externalLink", {
    url: "ftp://files.example.org/x",
    scheme: "ftp",
  });
  expect(app.openedUrls().length).toBe(2);

  // Another app's scheme asks once per site; the answer persists.
  await app.nativeEvent("id:page-1", "externalLink", {
    url: "magnet:?xt=urn:btih:abc",
    scheme: "magnet",
  });
  expect(app.shows("id:external-ask-bar")).toBe(true);
  expect(app.texts()).toContain("example.org wants to open an external app");
  await app.press("label:Not now");
  expect(app.shows("id:external-ask-bar")).toBe(false);
  expect(app.storage()["surffish.externalapps"]).toBe(
    '{"https://example.org":false}',
  );
  // Refused: the site's later app links stay quiet…
  await app.nativeEvent("id:page-1", "externalLink", {
    url: "spotify:track:1",
    scheme: "spotify",
  });
  expect(app.openedUrls().length).toBe(2);

  // …and the Settings row reports the policy and resets the choices.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "external");
  expect(app.texts()).toContain("External apps");
  expect(app.texts()).toContain("0 sites allowed");
  await app.press("label:Reset external app choices");
  expect(app.storage()["surffish.externalapps"]).toBe("{}");
  await app.press("label:Close settings");

  // Asking again opens: the choice is the site's, and it opens the link.
  await app.nativeEvent("id:page-1", "externalLink", {
    url: "magnet:?xt=urn:btih:abc",
    scheme: "magnet",
  });
  await app.press("label:Open");
  expect(app.openedUrls()).toEqual([
    "mailto:hi@example.org",
    "tel:+15551234567",
    "magnet:?xt=urn:btih:abc",
  ]);
  expect(app.storage()["surffish.externalapps"]).toBe(
    '{"https://example.org":true}',
  );

  // The allowed site's links open without asking again…
  await app.nativeEvent("id:page-1", "externalLink", {
    url: "spotify:track:1",
    scheme: "spotify",
  });
  expect(app.openedUrls().length).toBe(4);

  // …and the choice survives a restart.
  const app2 = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.externalapps": app.storage()["surffish.externalapps"] ?? "{}",
    },
  });
  // A fresh launch opens the New Tab page: navigate before firing events.
  await app2.keyboard.press("mod+l");
  await app2.type("id:omnibox", "https://example.org");
  await app2.submit("id:omnibox");
  await app2.waitUntil(() => app2.shows("id:page-1"));
  await app2.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app2.nativeEvent("id:page-1", "externalLink", {
    url: "spotify:track:2",
    scheme: "spotify",
  });
  expect(app2.openedUrls()).toEqual(["spotify:track:2"]);
  await app2.press("id:toolbar-overflow");
  await app2.chooseMenuItem("Settings");
  await app2.type("id:settings-search", "external");
  expect(app2.texts()).toContain("1 sites allowed");
});

test("a fullscreen page clears the frame's overlays out of its way", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  expect(app.shows("id:vertical-tabs")).toBe(true);
  await app.press("id:shelf-toggle");
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBeGreaterThan(0);

  // The page's video goes fullscreen: the rail and the shelf step aside
  // (Electron's page-fullscreen chrome half — the toolbar stays), and
  // return when the page shrinks back.
  await app.nativeEvent("id:page-1", "fullscreen", { entering: true });
  await app.wait(250);
  expect(app.shows("id:vertical-tabs")).toBe(false);
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBe(0);

  await app.nativeEvent("id:page-1", "fullscreen", { entering: false });
  await app.wait(250);
  expect(app.shows("id:vertical-tabs")).toBe(true);
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBeGreaterThan(0);
});

test("a committed trackpad swipe navigates the tab's history", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/b",
    title: "B",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });

  // The hint card rides the gesture: it shows on begin, and its progress
  // bar fills as AppKit tracks the swipe.
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "begin",
  });
  expect(app.shows("id:swipe-hint-1")).toBe(true);
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "progress",
    progress: 0.25,
  });
  const narrow = app.layout("id:swipe-hint-fill-1")?.width ?? 0;
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "progress",
    progress: 0.75,
  });
  const wide = app.layout("id:swipe-hint-fill-1")?.width ?? 0;
  expect(wide).toBeGreaterThan(narrow);

  // A committed swipe past the minimum progress navigates back (the
  // diagnostics line counts the frame's commits).
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "end",
    committed: true,
    peak: 0.75,
  });
  expect(app.shows("id:swipe-hint-1")).toBe(false);

  // A short flick, an uncommitted lift and a direction with no history do
  // not navigate.
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "end",
    committed: true,
    peak: 0.05,
  });
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "end",
    committed: false,
    peak: 0.9,
  });
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "forward",
    phase: "end",
    committed: true,
    peak: 0.9,
  });

  await app.keyboard.press("shift+escape");
  await app.type("id:settings-search", "diagnostics");
  expect(app.texts()).toContain("Swipes · 1 committed trackpad navigations");
});

test("cmd-click opens a background tab behind the current one", async () => {
  const app = await openWebTab();
  const url = app.value("id:omnibox");

  // The native ⌘+click path: a background request. The new tab joins
  // the session while the omnibox keeps the page the user is on.
  await app.nativeEvent("id:page-1", "openTab", {
    url: "https://example.org/behind",
    active: false,
    request: 0,
    background: true,
  });
  await app.waitUntil(
    () => (app.storage()["surffish.session"] ?? "").includes("behind"),
    { timeout: 2000 },
  );
  expect(app.value("id:omnibox")).toBe(url);
});

test("the pinned cluster is separated from the tabs behind it", async () => {
  const app = await openWebTab();

  // A second tab behind the pinned one: the divider draws between the
  // pinned cluster and the tabs behind it.
  await app.keyboard.press("mod+t");
  await app.keyboard.press("mod+shift+p");
  await app.hover("id:vertical-tabs");
  expect(app.shows("id:tab-strip-pinned-divider")).toBe(true);

  // Unpinning leaves no cluster, so the divider goes with it.
  await app.keyboard.press("mod+shift+p");
  await app.wait(150);
  expect(app.shows("id:tab-strip-pinned-divider")).toBe(false);
});

test("the shelf edge shows its resize grip and the shelf toggle is a band button", async () => {
  const app = await openWebTab();

  expect(app.shows("id:shelf-toggle")).toBe(true);
  await app.press("id:shelf-toggle");
  expect(app.shows("id:shelf-resize-grip")).toBe(true);
  await app.press("id:shelf-toggle");
  await app.wait(450);
  expect(app.shows("id:shelf-resize-grip")).toBe(false);
});

test("a swipe's card tracks the gesture and clears when the fingers lift", async () => {
  const app = await openWebTab();

  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "begin",
  });
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "progress",
    progress: 0.25,
  });
  const narrow = app.layout("id:swipe-hint-fill-1")?.width ?? 0;
  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "progress",
    progress: 0.9,
  });
  const wide = app.layout("id:swipe-hint-fill-1")?.width ?? 0;
  expect(wide).toBeGreaterThan(narrow);

  await app.nativeEvent("id:page-1", "swipe", {
    direction: "back",
    phase: "end",
    committed: false,
    peak: 0.9,
  });
  // The dragged page eases back to rest during the settle; the card
  // hides as soon as the fingers lift. The slide itself is the host's
  // transform — the Visual capture shows it mid-drag.
  await app.wait(400);
  expect(app.shows("id:swipe-hint-1")).toBe(false);
});

test("site data lists and clears what each site keeps", async () => {
  const sites = [
    { host: "example.com", cookies: 2, classes: ["cookies", "storage"] },
    { host: "example.org", cookies: 0, classes: ["cache"] },
  ];
  const app = await open("./App.tsx", {
    ...desktop,
    modules: {
      "surffish-nsh-native": {
        "SiteData.list": () => JSON.stringify({ sites }),
        "SiteData.clearSite": (host: string) =>
          JSON.stringify({ sites: sites.filter((site) => site.host !== host) }),
        "SiteData.clearAll": () => JSON.stringify({ sites: [] }),
      },
    },
  });

  // The store's records render in Settings → Privacy, with their counts.
  // (The list arrives from the native side on a later tick: waitUntil.)
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  expect(app.texts()).toContain("Cookies and site data");
  await app.waitUntil(() => app.texts().includes("2 sites with data"));
  expect(app.texts()).toContain("2 cookies · cookies, storage");
  expect(app.shows("label:Clear site data for example.org")).toBe(true);

  // Forgetting a site clears it — the native side answers with the store
  // as it is afterwards — and the message asks for the reload.
  await app.press("label:Clear site data for example.com");
  await app.waitUntil(() =>
    app.texts().includes("Forgot example.com. Reload the page to start fresh."),
  );
  expect(app.shows("label:Clear site data for example.com")).toBe(false);
  await app.waitUntil(() => app.texts().includes("1 site with data"));

  // Clearing all empties the store.
  await app.press("label:Clear all site data");
  await app.waitUntil(() =>
    app
      .texts()
      .includes("Cleared every site's data. Reload pages to start fresh."),
  );
  await app.waitUntil(() => app.texts().includes("0 sites with data"));
});

test("browser import previews and merges into the library", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.bookmarks": JSON.stringify([
        { url: "https://example.org/keep", title: "Keep", pinned: false },
      ]),
    },
    modules: {
      "surffish-nsh-native": {
        "BrowserImport.sources": () =>
          JSON.stringify([
            {
              id: "chrome:/Users/x/Chrome",
              browser: "chrome",
              label: "Chrome",
              profile: "Default",
              hasBookmarks: true,
              hasHistory: true,
            },
            {
              id: "firefox:/Users/x/Firefox",
              browser: "firefox",
              label: "Firefox",
              profile: "default",
              hasBookmarks: true,
              hasHistory: false,
            },
          ]),
        "BrowserImport.bookmarks": () =>
          JSON.stringify([
            {
              title: "Bookmarks Bar",
              children: [
                {
                  title: "Dev",
                  children: [
                    { title: "Rust", url: "https://www.rust-lang.org/" },
                    { title: "Keep", url: "https://example.org/keep" },
                  ],
                },
                { title: "Direct", url: "https://direct.example/" },
              ],
            },
          ]),
        "BrowserImport.history": () =>
          JSON.stringify([
            {
              url: "https://example.org/keep",
              title: "Keep",
              visitedAt: 1700000000000,
            },
            {
              url: "https://news.example/?utm_source=x",
              title: "News",
              visitedAt: 1700000100000,
            },
          ]),
      },
    },
  });

  // The row's panel lists the found profiles; the first is selected.
  // (The scan arrives from the native side on a later tick: waitUntil.)
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Import from a browser");
  await app.waitUntil(
    () =>
      app.shows("label:Import from Chrome — Default") &&
      app.shows("label:Import from Firefox — default"),
  );

  // The preview counts what the source holds: three bookmarks in two
  // folders, one of them already bookmarked here.
  await app.press("label:Preview import");
  await app.waitUntil(() =>
    app.texts().join(" ").includes("Found 3 bookmarks in 2 folders"),
  );
  expect(app.texts().join(" ")).toContain(
    "Found 3 bookmarks in 2 folders · 1 already bookmarked",
  );

  // History is off by default; turning the chip on previews it too.
  await app.press("label:Import history");
  await app.press("label:Preview import");
  await app.waitUntil(() =>
    app.texts().join(" ").includes("· 2 history entries"),
  );

  // Importing merges, as Electron does: the duplicate is skipped and the
  // rest land under an "Imported from …" folder.
  await app.press("label:Import now");
  await app.waitUntil(() =>
    app.texts().join(" ").includes("Added 2 bookmarks in 2 folders"),
  );
  const texts = app.texts().join(" ");
  expect(texts).toContain(
    "Added 2 bookmarks in 2 folders to “Imported from Chrome” (1 duplicate skipped).",
  );
  expect(texts).toContain(
    "Added 2 of 2 history entries (Surffish keeps the newest 500).",
  );

  // The library shows the imported folders; history took the entries.
  await app.press("label:Close settings");
  await app.press("id:shelf-toggle");
  await app.press("label:Segment bookmarks");
  expect(app.texts()).toContain("Imported from Chrome / Bookmarks Bar / Dev");
  expect(app.shows("label:Open Rust")).toBe(true);
  await app.press("label:Segment history");
  expect(app.shows("label:Open News")).toBe(true);

  // And the import persists with the library.
  const app2 = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.bookmarks": app.storage()["surffish.bookmarks"] ?? "[]",
      "surffish.bookmarkfolders":
        app.storage()["surffish.bookmarkfolders"] ?? "[]",
      "surffish.history": app.storage()["surffish.history"] ?? "[]",
    },
  });
  await app2.press("id:shelf-toggle");
  await app2.press("label:Segment bookmarks");
  expect(app2.shows("label:Open Rust")).toBe(true);
  await app2.press("label:Segment history");
  expect(app2.shows("label:Open News")).toBe(true);
});

test("the kill switch blocks traffic while the SSH proxy is down", async () => {
  const app = await open("./App.tsx", desktop);

  // The Settings row toggles it; the hint reports the state, as
  // Electron's kill-switch row does.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "kill switch");
  expect(app.texts()).toContain("Kill switch");
  expect(app.texts()).toContain(
    "Blocks proxied traffic if the proxy stops answering.",
  );
  await app.press("label:Proxy kill switch");
  expect(
    app
      .texts()
      .some((text) => text.includes("Turns on when the SSH proxy is running.")),
  ).toBe(true);

  // A tunnel that cannot come up leaves traffic blocked: the banner shows
  // with its Retry (a down or coming-up tunnel is the blocked state).
  await app.clear("id:settings-search");
  await app.clear("label:SSH target");
  await app.type("label:SSH target", "nosuchhost.invalid");
  await app.press("label:Start SSH proxy");
  await app.press("label:Close settings");
  expect(app.shows("id:proxy-down-bar")).toBe(true);
  expect(
    app
      .texts()
      .some((text) => text.startsWith("Proxy down – traffic blocked.")),
  ).toBe(true);
  expect(
    app
      .texts()
      .some((text) => text.includes("sites with a Direct rule still load")),
  ).toBe(true);

  // Retry brings the tunnel up again; the same dead host keeps it down, so
  // the banner stays (Electron resumes on the first good probe).
  await app.press("label:Retry proxy");
  await app.wait(800);
  expect(app.shows("id:proxy-down-bar")).toBe(true);

  // The switch turns the blocking off and on again.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "kill switch");
  await app.press("label:Proxy kill switch");
  await app.press("label:Close settings");
  expect(app.shows("id:proxy-down-bar")).toBe(false);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "kill switch");
  await app.press("label:Proxy kill switch");
  await app.press("label:Close settings");
  expect(app.shows("id:proxy-down-bar")).toBe(true);

  // The diagnostics report the guard with the connection line.
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.clear("id:settings-search");
  await app.type("id:settings-search", "diagnostics");
  expect(
    app.texts().some((text) => text.includes("kill switch blocking")),
  ).toBe(true);
});

test("site routes list, validate, remove and persist", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "routes");
  expect(app.texts()).toContain("Site routes");

  // An unusable pattern is refused with a message, as Electron's panel is.
  await app.type("id:site-route-input", "not a host");
  await app.press("label:Add site route");
  expect(
    app.texts().some((text) => text.includes("isn't a site pattern")),
  ).toBe(true);

  // A Direct rule lands (the row's default choice) and the input clears.
  await app.clear("id:site-route-input");
  await app.type("id:site-route-input", "*.example.com");
  await app.press("label:Add site route");
  expect(app.texts()).toContain("*.example.com · Direct");
  expect(app.value("id:site-route-input")).toBe("");

  // A pattern's duplicate is refused.
  await app.type("id:site-route-input", "*.example.com");
  await app.press("label:Add site route");
  expect(app.texts()).toContain("*.example.com already has a rule.");

  // The route picker chooses Proxy (SSH) for the next rule.
  await app.clear("id:site-route-input");
  await app.press("label:Site route choice");
  await app.chooseMenuItem("Proxy");
  await app.type("id:site-route-input", "https://direct.test/x");
  await app.press("label:Add site route");
  expect(app.texts()).toContain("direct.test · Proxy (SSH)");

  // The kill switch's hint acknowledges Direct sites keep loading.
  await app.clear("id:settings-search");
  await app.type("id:settings-search", "kill switch");
  expect(
    app
      .texts()
      .some((text) => text.includes("Sites with a Direct rule still load.")),
  ).toBe(true);

  // Removing a rule drops its row.
  await app.clear("id:settings-search");
  await app.type("id:settings-search", "routes");
  await app.press("label:Remove route *.example.com");
  expect(app.texts()).not.toContain("*.example.com · Direct");
  expect(app.texts()).toContain("direct.test · Proxy (SSH)");

  // The rules persist with the library.
  const app2 = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.siteroutes": app.storage()["surffish.siteroutes"] ?? "[]",
    },
  });
  await app2.press("id:toolbar-overflow");
  await app2.chooseMenuItem("Settings");
  await app2.type("id:settings-search", "routes");
  expect(app2.texts()).toContain("direct.test · Proxy (SSH)");
  expect(app2.texts()).not.toContain("*.example.com · Direct");
});

test("screen sharing asks per prompt and marks the sharing tab", async () => {
  const app = await openWebTab();
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/share",
    title: "Share",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // A getDisplayMedia ask shows the bar until answered (Electron's
  // per-prompt consent: nothing is remembered between asks).
  await app.nativeEvent("id:page-1", "screenShare", {
    host: "example.com",
    phase: "ask",
    id: 1,
  });
  expect(app.shows("id:screen-share-bar")).toBe(true);
  expect(app.texts()).toContain("example.com wants to share your screen");
  await app.press("label:Don't share");
  expect(app.shows("id:screen-share-bar")).toBe(false);

  // Allowing it hands the page to WebKit's picker; the share starting
  // marks the tab's strip, ending clears it.
  await app.nativeEvent("id:page-1", "screenShare", {
    host: "example.com",
    phase: "ask",
    id: 2,
  });
  await app.press("label:Share screen");
  expect(app.shows("id:screen-share-bar")).toBe(false);
  await app.nativeEvent("id:page-1", "screenShare", {
    host: "example.com",
    phase: "sharing",
    id: 0,
  });
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  expect(app.texts()).toContain("⧉");
  await app.nativeEvent("id:page-1", "screenShare", {
    host: "example.com",
    phase: "ended",
    id: 0,
  });
  expect(app.texts()).not.toContain("⧉");

  // A navigation away from the asking page drops its ask.
  await app.nativeEvent("id:page-1", "screenShare", {
    host: "example.com",
    phase: "ask",
    id: 3,
  });
  expect(app.shows("id:screen-share-bar")).toBe(true);
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/other",
    title: "Other",
    loading: true,
    canGoBack: true,
    canGoForward: false,
  });
  expect(app.shows("id:screen-share-bar")).toBe(false);
});

test("auto-archive closes idle tabs and switch-to-open-tab reuses a tab", async () => {
  const app = await openWebTab({ clock: {} });
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("label:New tab");
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.press("label:Archive unused tabs After 12 hours");
  await app.press("label:Switch to open tab");
  await app.press("label:Close settings");

  // Switch to open tab: typing the open tab's address returns to it
  // instead of navigating the new tab.
  await app.type("id:omnibox", "example.org");
  await app.submit("id:omnibox");
  expect(app.value("id:omnibox")).toBe("https://example.org/");
  expect(app.shows("id:page-1")).toBe(true);

  // A fresh new tab, then the first tab idles past 12 hours: it closes
  // into the Archived list.
  await app.press("label:New tab");
  // Jump the wall clock past 12 hours at once (as if the device woke):
  // runFor would step frame-by-frame through ~3M frames.
  await app.clock?.fastForward(13 * 60 * 60_000);
  expect(app.shows("id:page-1")).toBe(false);
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-archive-toggle");
  expect(app.texts()).toContain("Org");
});

test("the tab right-click menu offers close, duplicate, pin and bookmark", async () => {
  const app = await openWebTab();
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  await app.rightClick("label:Org");
  const labels = app.menu()?.map((entry) => entry.label) ?? [];
  expect(labels).toContain("Close tab");
  expect(labels).toContain("Duplicate");
  expect(labels).toContain("Pin tab");
  expect(labels).toContain("Bookmark this tab");
  expect(labels).toContain("Copy link address");
  expect(labels).toContain("Close other tabs");
  await app.chooseMenuItem("Duplicate");
  expect(app.shows("id:page-2")).toBe(true);
  await app.rightClick("label:Org >> nth=0");
  await app.chooseMenuItem("Pin tab");
  // The duplicate (now active) is still on screen; the pinned
  // original renders as a monogram in the rail.
  expect(app.shows("id:page-2")).toBe(true);
});

test("shelf history rows have a right-click menu that removes the entry", async () => {
  const app = await openWebTab();
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("id:shelf-toggle");
  await app.press("label:Segment history");
  await app.rightClick("label:Open Org");
  const labels = app.menu()?.map((entry) => entry.label) ?? [];
  expect(labels).toContain("Open in new tab");
  expect(labels).toContain("Bookmark");
  expect(labels).toContain("Remove from history");
  await app.chooseMenuItem("Remove from history");
  expect(app.texts()).not.toContain("Org");
});

test("disabling the command palette blocks ⌘K", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "command palette");
  await app.press("label:Command palette setting");
  await app.press("label:Close settings");
  await app.keyboard.press("mod+k");
  expect(app.shows("id:palette-input")).toBe(false);
});

test("Bramble search exposes extension update feedback", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-extensions");
  await app.chooseMenuItem("Manage extensions…");
  await app.type("id:settings-search", "bramble");
  await app.press("label:Check for extension updates");
  expect(app.shows("id:extension-update-status")).toBe(true);
  await app.press("label:Copy Bramble details");
  await app.waitUntil(() => app.texts().includes("Copied"), { timeout: 2000 });
  expect(app.clipboard() ?? "").toContain("Bramble\n");
  expect(app.clipboard() ?? "").toContain("update");
});

test("extension enable/disable toggles the loaded state", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "extension");
  await app.waitUntil(
    () => app.texts().some((text) => text.includes("Bramble")),
    { timeout: 10000 },
  );
  await app.press("label:Disable Bramble");
  expect(app.storage()["surffish.installedExtensions"]).toContain(
    '"enabled":false',
  );
});

test("spaces can be created and renamed from Settings", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "spaces");
  await app.press("label:New space");
  await app.waitUntil(() => app.shows("id:space-name-2"), { timeout: 10000 });
  await app.type("id:space-name-2", "Work");
  expect(app.storage()["surffish.spaces"]).toContain("Work");
});

test("pausing a feed stops its poll refresh", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    network: {
      "GET https://example.org/feed.xml": {
        body: `<?xml version="1.0"?><rss version="2.0"><channel><title>Example Feed</title><item><title>First post</title><link>https://example.org/first</link><description>About the first post</description></item></channel></rss>`,
      },
    },
  });
  await app.press("id:shelf-toggle");
  await app.press("label:Segment feeds");
  await app.type("id:feed-input", "https://example.org/feed.xml");
  await app.press("id:feed-add");
  await app.waitUntil(() => app.texts().includes("First post"));
  await app.press("label:Pause Example Feed");
  expect(app.shows("label:Resume Example Feed")).toBe(true);
  expect(app.storage()["surffish.feedpaused"]).toContain(
    "example.org/feed.xml",
  );
});

test("watchers pause and check now from Settings", async () => {
  const app = await openWebTab();
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "watch this page");
  await app.submit("id:palette-input");
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "page watchers");
  await app.press("label:Pause watching https://example.org/");
  expect(app.shows("label:Resume watching https://example.org/")).toBe(true);
  expect(app.storage()["surffish.watcherpaused"]).toContain("example.org");
  await app.press("label:Check now https://example.org/");
});

test("quick unlock defaults to Touch ID only and can be disabled", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "bramble quick unlock");
  await app.press("label:Quick unlock Touch ID only");
  expect(app.storage()["surffish.quickunlock.biometryonly"]).toBe("false");
  await app.press("label:Quick unlock enabled");
  expect(app.storage()["surffish.quickunlock.enabled"]).toBe("false");
  expect(app.shows("id:quick-unlock")).toBe(false);
});

test("clear finished downloads keeps live ones and opens the folder", async () => {
  const app = await openWebTab();
  await app.nativeEvent("id:page-1", "download", {
    id: 1,
    name: "done.zip",
    path: "/tmp/done.zip",
    state: "done",
  });
  await app.nativeEvent("id:page-1", "download", {
    id: 2,
    name: "live.zip",
    path: "",
    state: "downloading",
    progress: 0.5,
  });
  await app.press("id:shelf-toggle");
  await app.press("label:Segment downloads");
  await app.press("label:Clear finished downloads");
  expect(app.texts()).toContain("live.zip");
  expect(app.texts()).not.toContain("done.zip");
  await app.press("label:Open Downloads folder");
});

test("feed discovery finds the active page's advertised feeds", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    network: {
      "GET https://example.org/": {
        body: `<html><head><link rel="alternate" type="application/rss+xml" title="Example Feed" href="/feed.xml"><link rel="alternate" type="application/atom+xml" title="Example Atom" href="/atom.xml"></head><body>hi</body></html>`,
      },
      "GET https://example.org/feed.xml": {
        body: `<?xml version="1.0"?><rss version="2.0"><channel><title>Example Feed</title><item><title>First post</title><link>https://example.org/first</link><description>About the first post</description></item></channel></rss>`,
      },
    },
  });
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "https://example.org/");
  await app.submit("id:omnibox");
  await app.waitUntil(() => app.shows("id:page-1"));
  await app.press("id:shelf-toggle");
  await app.press("label:Segment feeds");
  await app.press("label:Discover feeds on this page");
  await app.waitUntil(() => app.texts().includes("Example Feed"));
  expect(app.texts()).toContain("Example Atom");
  await app.press("label:Add discovered feed Example Feed");
  await app.waitUntil(() => app.texts().includes("Example Feed (1 unread)"));
});

test("translate selection opens Google Translate for the selection", async () => {
  const app = await openWebTab();
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.keyboard.press("mod+k");
  await app.type("id:palette-input", "translate selection");
  await app.submit("id:palette-input");
  await app.nativeEvent("id:page-1", "selectionText", { text: "bonjour" });
  await app.waitUntil(() => app.shows("id:page-2"), { timeout: 10000 });
});

test("the weather provider picker loads MET Norway forecasts", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    network: {
      "GET https://api.met.no/weatherapi/locationforecast/2.0/compact.json?lat=51.5&lon=-0.12":
        {
          body: JSON.stringify({
            properties: {
              timeseries: [
                {
                  time: "2026-12-22T06:00:00Z",
                  data: {
                    instant: { details: { air_temperature: 12.5 } },
                    next_1_hours: { details: { symbol_code: "clearsky_day" } },
                  },
                },
                {
                  time: "2026-12-22T12:00:00Z",
                  data: {
                    instant: { details: { air_temperature: 15 } },
                    next_1_hours: {
                      details: { symbol_code: "partlycloudy_day" },
                    },
                  },
                },
              ],
            },
          }),
        },
    },
  });
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "weather provider");
  await app.press("label:Weather provider MET Norway");
  expect(app.storage()["surffish.newtab.weatherprovider"]).toBe('"metnorway"');
  await app.press("label:Close settings");
  await app.press("label:New tab");
  await app.waitUntil(() => app.texts().some((text) => text.includes("13°C")), {
    timeout: 10000,
  });
});

test("the AM/PM toggle hides the period on a 12-hour clock", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "clock");
  await app.press("label:Show AM/PM on clock");
  expect(app.storage()["surffish.newtab.showampm"]).toBe("false");
});

test("the collapsed space switcher has a right-click menu", async () => {
  const app = await open("./App.tsx", desktop);
  await app.rightClick("label:Space: Space 1");
  expect(app.menu()?.some((item) => item.label === "New space")).toBe(true);
  await app.chooseMenuItem("New space");
  expect(app.shows("id:vertical-tabs")).toBe(true);
});

test("the New Tab customize panel toggles clock visibility", async () => {
  const app = await open("./App.tsx", desktop);
  await app.waitUntil(() => app.shows("id:newtab-clock"));
  await app.press("id:newtab-customize");
  await app.press("label:Customize Hide clock");
  expect(app.storage()["surffish.newtab.hideclock"]).toBe("true");
  await app.wait(300);
  expect(app.shows("id:newtab-clock")).toBe(false);
});

test("proxy test connection reports the SOCKS probe result", async () => {
  const app = await openWebTab();
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "ssh proxy");
  await app.press("label:Test SSH proxy connection");
  await app.press("label:Close settings");
  await app.nativeEvent("id:page-1", "proxyTest", {
    ok: false,
    ms: 42,
    error: "Connection refused",
  });
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "ssh proxy");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("SOCKS probe failed")),
  );
});

test("forecast days and world-clock differences persist", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "forecast days");
  await app.press("label:Forecast days 7");
  expect(app.storage()["surffish.newtab.forecastdays"]).toBe("7");
  await app.type("id:settings-search", "time zone");
  await app.press("label:Show world-clock differences");
  expect(app.storage()["surffish.newtab.showdifferences"]).toBe("true");
});

test("vertical position is a percentage and restores", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "vertical position");
  await app.press("label:New Tab vertical position 75%");
  expect(app.storage()["surffish.newtab.verticalposition"]).toBe("75");
});

test("weather position and size persist", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "weather layout");
  await app.press("label:Weather position Corner");
  expect(app.storage()["surffish.newtab.weatherposition"]).toBe('"corner"');
  await app.press("label:Weather size Large");
  expect(app.storage()["surffish.newtab.weathersize"]).toBe('"large"');
});

test("IP locate loads the detected city's weather", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    network: {
      "GET https://ipapi.co/json/": {
        body: JSON.stringify({
          latitude: 48.85,
          longitude: 2.35,
          city: "Paris",
          country_name: "France",
        }),
      },
      "GET https://api.open-meteo.com/v1/forecast?latitude=48.85&longitude=2.35&current_weather=true":
        {
          body: JSON.stringify({
            current_weather: { temperature: 21.4, weathercode: 0 },
          }),
        },
    },
  });
  await app.wait(500);
  await app.press("label:Change weather city");
  await app.press("label:Use my location for weather");
  await app.waitUntil(() => app.texts().some((text) => text.includes("21°C")), {
    timeout: 10000,
  });
});

test("ad-block and SSH settings persist", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "ad blocking");
  await app.press("label:Ad blocking setting");
  expect(app.storage()["surffish.blocking"]).toBe("false");
  await app.type("id:settings-search", "ssh proxy");
  await app.type("label:SSH target", "proxy.example.com");
  expect(app.storage()["surffish.sshtarget"]).toBe('"proxy.example.com"');
  await app.clear("label:SOCKS port");
  await app.type("label:SOCKS port", "2222");
  expect(app.storage()["surffish.sshport"]).toBe('"2222"');
});

test("New Tab settings restore from JSON-encoded storage", async () => {
  // persist() JSON-encodes, so booleans/numbers/enums arrive quoted
  // ("true", "75", "52"); the restore must decode before comparing.
  const app = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.newtab.hideclock": '"true"',
      "surffish.newtab.verticalposition": '"75"',
      "surffish.newtab.iconsize": '"52"',
      "surffish.blocking": '"false"',
      "surffish.sshtarget": '"proxy.example.com"',
      "surffish.sshport": '"2222"',
      "surffish.sshlan": '"true"',
    },
  });
  await app.wait(400);
  expect(app.shows("id:newtab-clock")).toBe(false);
});

test("a tab group can be renamed from its header", async () => {
  const app = await openWebTab();
  await app.hover("id:vertical-tabs");
  await app.wait(250);
  await app.press("id:rail-panel-pin");
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.rightClick("label:Org");
  await app.chooseMenuItem("Group > Blue");
  expect(app.texts()).toContain("Blue group");

  await app.rightClick("label:Group Blue group (1 tabs)");
  await app.chooseMenuItem("Rename group…");
  expect(app.shows("id:group-rename")).toBe(true);
  await app.clear("id:group-rename-input");
  // The draft lives in a signal object, so each keystroke re-renders the
  // overlay; type key by key and confirm the field holds the full name.
  for (const key of ["r", "e", "s", "e", "a", "r", "c", "h"])
    await app.keyboard.press(key);
  expect(app.value("id:group-rename-input")).toBe("research");
  await app.press("id:group-rename-save");
  expect(app.texts()).toContain("research");
  const stored = JSON.parse(app.storage()["surffish.tabgroups"] ?? "{}");
  expect(
    Object.values(stored).some((group: any) => group.name === "research"),
  ).toBe(true);
});

test("corrupt stored preferences fall back to defaults instead of crashing", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.theme": "{not json",
      "surffish.bookmarks": "not json at all",
      "surffish.toolbar": "{broken",
      "surffish.tabgroups": "{broken",
      "surffish.installedExtensions": "[[[",
      "surffish.newtab.worldclocks": "{bad",
      "surffish.history": "42",
    },
  });
  await app.waitUntil(() => app.shows("id:newtab-clock"), { timeout: 10000 });
  expect(app.shows("id:toolbar-overflow")).toBe(true);
  // The default (dark) frame and default toolbar render despite the
  // corrupt theme/layout values.
  expect(app.texts().some((text) => text.startsWith("London"))).toBe(true);
});

test("the clock vertical position persists independently", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "clock vertical position");
  await app.press("label:New Tab clock vertical position 75%");
  expect(app.storage()["surffish.newtab.clockverticalposition"]).toBe("75");
});

test("the new tab page setting changes what a fresh tab opens", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.type("id:settings-search", "new tab opens");
  await app.press("label:New tab opens Bonjourr (online)");
  expect(app.storage()["surffish.newtabpage"]).toBe('"bonjourr"');
  await app.press("label:Close settings");
  await app.keyboard.press("mod+t");
  await app.waitUntil(() => app.shows("id:page-2"), { timeout: 5000 });
});

test("the forecast shows precipitation probability when reported", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    network: {
      "GET https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.12&current_weather=true":
        {
          body: JSON.stringify({
            current_weather: { temperature: 18.2, weathercode: 61 },
          }),
        },
      "GET https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.12&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=4&timezone=auto":
        {
          body: JSON.stringify({
            daily: {
              time: ["2026-12-22", "2026-12-23"],
              temperature_2m_max: [20, 19],
              temperature_2m_min: [11, 10],
              weathercode: [61, 0],
              precipitation_probability_max: [42, 5],
            },
          }),
        },
    },
  });
  await app.waitUntil(
    () => app.texts().some((text) => text.includes("42% rain")),
    { timeout: 10000 },
  );
});

test("world clocks beyond the original three render their own times", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    storage: {
      "surffish.newtab.worldclocks": JSON.stringify([
        { name: "Paris", tz: "Europe/Paris" },
        { name: "Singapore", tz: "Asia/Singapore" },
        { name: "Sydney", tz: "Australia/Sydney" },
      ]),
    },
  });
  await app.waitUntil(
    () => app.texts().some((text) => text.startsWith("Paris")),
    { timeout: 10000 },
  );
  expect(app.texts().some((text) => text.startsWith("Singapore"))).toBe(true);
  expect(app.texts().some((text) => text.startsWith("Sydney"))).toBe(true);
});
