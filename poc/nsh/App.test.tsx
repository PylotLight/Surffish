import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("the omnibox searches, opens addresses and cancels edits", async () => {
  const app = await open("./App.tsx", desktop);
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
  await app.press("label:Pin tabs panel");
  expect(app.texts()).toContain("♪");

  await app.keyboard.press("mod+f");
  expect(app.shows("id:find-bar")).toBe(true);
  await app.type("id:find-input", "example");
  await app.submit("id:find-input");
  await app.press("label:Close find");
  expect(app.shows("id:find-bar")).toBe(false);
});

test("tab marks keep favicons and monograms underneath state badges", async () => {
  const app = await open("./App.tsx", desktop);
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("label:Pin tabs panel");
  expect(app.texts()).toContain("E");
  expect(app.shows("label:Close Org")).toBe(true);
  await app.nativeEvent("id:page-1", "favicon", {
    url: "https://example.org/icon.svg",
  });
  expect(app.shows("id:tab-favicon-1")).toBe(false);
  await app.nativeEvent("id:page-1", "favicon", {
    url: "https://example.org/icon.png?v=1",
  });
  expect(app.shows("id:tab-favicon-1")).toBe(true);
  await app.nativeEvent("id:page-1", "audio", { playing: true });
  expect(app.shows("id:tab-badge-1")).toBe(true);
  expect(app.shows("id:tab-favicon-1")).toBe(true);
  await app.press("label:New tab");
  expect(app.shows("label:New tab")).toBe(true);
  expect(app.shows("label:Close Org")).toBe(false);
  await app.hover("label:Org");
  expect(app.shows("label:Close Org")).toBe(true);
});

test("tabs switch and the shelf pops out without replacing the pages", async () => {
  const app = await open("./App.tsx", desktop);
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

  // Reader mode toggles per tab.
  await app.press("label:Turn on reader mode");
  expect(app.shows("label:Turn off reader mode")).toBe(true);
  await app.press("label:Turn off reader mode");
  expect(app.shows("label:Turn on reader mode")).toBe(true);

  // Read aloud: a speech event flips the toolbar button.
  await app.nativeEvent("id:page-1", "speech", { speaking: true });
  expect(app.shows("label:Stop reading aloud")).toBe(true);
  await app.nativeEvent("id:page-1", "speech", { speaking: false });
  expect(app.shows("label:Read aloud")).toBe(true);

  // A saved screenshot lands in the downloads list.
  await app.nativeEvent("id:page-1", "screenshot", {
    saved: true,
    path: "/Users/x/Downloads/surffish-shot.png",
  });
  expect(app.shows("id:shelf-toggle")).toBe(true);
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
  await app.press("label:Settings >> nth=0");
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
  await app.press("label:Unpin tabs panel");
  await app.hover("id:omnibox");
  await app.wait(250);
  expect(app.shows("label:Pinned site https://example.org/x")).toBe(true);
});

test("settings open and the SSH proxy validates its port", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("label:Settings");
  expect(app.shows("id:settings")).toBe(true);
  expect(app.texts()).toContain("CONNECTION");

  await app.clear("label:SSH target");
  await app.type("label:SSH target", "nas");
  await app.clear("label:SOCKS port");
  await app.type("label:SOCKS port", "65536");
  await app.press("label:Start SSH proxy");
  expect(app.texts()).toContain("Enter a port between 1 and 65535");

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
  await app.press("label:Clear history now");

  // Privacy's Notifications row asks for the system permission.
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
  await app.press("label:Home");
  expect(app.value("id:omnibox")).toBe("https://surffish.test");

  // Clock format: 12-hour puts AM/PM on the New Tab clock.
  await app.press("label:Settings");
  await app.press("label:Clock format 12-hour");
  await app.press("label:Close settings");
  await app.press("label:New tab");
  expect(app.shows("id:newtab")).toBe(true);
  expect(app.texts().some((text) => /AM|PM/.test(text))).toBe(true);
});

test("translate sends the page through Google Translate", async () => {
  const app = await open("./App.tsx", desktop);

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  await app.press("label:Settings");
  await app.type("id:settings-search", "translate");
  expect(app.texts()).toContain("Translate");
  await app.press("label:Translate page");
  expect(app.value("id:omnibox")).toBe(
    "https://translate.google.com/translate?sl=auto&tl=en&u=https%3A%2F%2Fexample.org%2F",
  );

  // The language picker retargets; the choice persists.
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

  await app.press("label:Settings");
  await app.press("label:Clock size Large");
  await app.press("label:Close settings");
  const large = app.layout("id:newtab-clock")?.height ?? 0;
  expect(large).toBeGreaterThan(normal);

  await app.press("label:Settings");
  await app.press("label:Clock size Small");
  await app.press("label:Close settings");
  const small = app.layout("id:newtab-clock")?.height ?? 0;
  expect(small).toBeLessThan(normal);
});

test("ad rules can be managed", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("label:Settings");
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
  const app = await open("./App.tsx", desktop);

  // The native side answers with the state (while the page is mounted).
  await app.nativeEvent("id:page-1", "defaultBrowser", { isDefault: true });
  await app.press("label:Settings");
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
  await app.press("label:Pin tabs panel");
  const railBefore = app.layout("id:rail-panel")?.width ?? 0;
  expect(railBefore).toBeGreaterThan(0);
  await app.drag("id:rail-resize", { x: 50 });
  const railAfter = app.layout("id:rail-panel")?.width ?? 0;
  expect(railAfter).toBeGreaterThan(railBefore);
});

test("links open in the glance sheet", async () => {
  const app = await open("./App.tsx", desktop);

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

  await app.press("label:Settings");
  await app.type("id:settings-search", "updates");
  expect(app.texts()).toContain("Updates");
  await app.press("label:Check for updates");
  // The check resolves: a development run has no update source, so the
  // row reports up to date.
  await app.waitUntil(() => !app.texts().includes("Checking…"), {
    timeout: 6000,
  });
  expect(app.texts()).toContain("Up to date");
});

test("the library exports", async () => {
  const app = await open("./App.tsx", desktop);

  // The native side writes the JSON and reports where it landed (while
  // the page is mounted).
  await app.nativeEvent("id:page-1", "libraryExported", {
    path: "/Users/x/Downloads/surffish-library.json",
  });
  await app.press("label:Settings");
  await app.type("id:settings-search", "library");
  expect(app.texts()).toContain("Library");
  await app.press("label:Export library");
  expect(
    app.texts().some((text) => text.includes("surffish-library.json")),
  ).toBe(true);
});

test("idle tabs sleep and wake", async () => {
  const app = await open("./App.tsx", { ...desktop, clock: {} });

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  await app.press("label:New tab");
  // Split shows both panes, so the slept tab's placeholder is on screen.
  await app.press("id:split-toggle");

  await app.press("label:Settings");
  await app.press("label:Sleep tabs 5 minutes");
  await app.press("label:Close settings");

  // Six idle minutes: the idle tab's page unloads for its placeholder.
  await app.clock?.runFor(6 * 60_000);
  expect(app.texts()).toContain("Tab slept — select it to wake");

  // Selecting the slept tab wakes it: its page remounts.
  await app.press("label:Pin tabs panel");
  await app.press("label:Org");
  expect(app.shows("id:page-1")).toBe(true);
});

test("spaces hold separate tab sets", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("label:Pin tabs panel");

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
  const app = await open("./App.tsx", desktop);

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

test("the star bookmarks the active tab and the theme toggles", async () => {
  const app = await open("./App.tsx", desktop);

  await app.press("id:shelf-toggle");
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBeGreaterThan(0);
  expect(app.texts()).toContain("Load Bramble");
  await app.press("label:Segment notes");
  expect(app.shows("id:notes-input")).toBe(true);
  await app.press("label:Segment bookmarks");
  expect(app.texts()).toContain(
    "No bookmarks yet — use the star in the toolbar.",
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
  await app.press("label:Bookmark this tab");
  await app.press("label:Remove bookmark");
  // Bookmarking again shows the page as a New Tab quick link.
  await app.press("label:Bookmark this tab");
  await app.press("label:New tab");
  expect(app.shows("id:newtab")).toBe(true);
  expect(app.texts()).toContain("Org");
  // The New Tab page carries weather city chips and a world clock.
  expect(app.texts()).toContain("Tokyo");

  // The bookmark bar (mod+shift+b) lists bookmarks as chips.
  await app.keyboard.press("mod+shift+b");
  expect(app.shows("id:bookmark-bar")).toBe(true);
  await app.press("label:Bookmark Org");
  expect(app.value("id:omnibox")).toBe("https://example.org/");

  // The command palette (mod+k) filters and runs a command.
  await app.keyboard.press("mod+k");
  expect(app.shows("id:command-palette")).toBe(true);
  await app.type("id:palette-input", "theme");
  expect(app.texts()).toContain("Switch to light");
  await app.submit("id:palette-input");
  expect(app.shows("id:command-palette")).toBe(false);
  // The theme button flipped to light: its label (and tooltip) now offers
  // to switch back to dark.
  expect(app.shows("label:Switch to dark")).toBe(true);
});

test("bookmark folders group the shelf's bookmarks", async () => {
  const app = await open("./App.tsx", desktop);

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
  const app = await open("./App.tsx", desktop);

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
  const app = await open("./App.tsx", desktop);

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
  const app = await open("./App.tsx", desktop);
  await app.press("label:Pin tabs panel");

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
  expect(labels).toContain("Group: Blue");
  expect(labels).toContain("No group");
  await app.chooseMenuItem("Group: Blue");

  // Re-opening shows the chosen colour checked.
  await app.rightClick("label:Org");
  const chosen = app.menu()?.find((entry) => entry.label === "Group: Blue ✓");
  expect(chosen).toBeTruthy();
});

test("tabs can be archived and restored", async () => {
  const app = await open("./App.tsx", desktop);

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
  await app.press("id:split-toggle");
  expect(app.shows("label:Close split view")).toBe(true);
  await app.press("id:split-toggle");
  expect(app.shows("label:Open split view")).toBe(true);
});

test("the rail footer reaches the archive, settings and quit", async () => {
  const app = await open("./App.tsx", desktop);

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.org/",
    title: "Org",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });

  // Pin the panel open and reach its footer.
  await app.press("label:Pin tabs panel");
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

  // Settings replaces the page area; the rail steps aside.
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
  const app = await open("./App.tsx", desktop);
  await app.press("label:Pin tabs panel");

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
  expect(app.texts()).toContain("Example Feed");

  // Opening the item opens its link in a new tab.
  await app.press("label:First post");
  expect(app.shows("id:page-2")).toBe(true);
});

test("triple-clicking the brand swims the fish", async () => {
  const app = await open("./App.tsx", { ...desktop, clock: {} });

  // Two clicks do nothing; the third trips the egg.
  await app.press("id:brand");
  await app.press("id:brand");
  expect(app.shows("id:brand-egg")).toBe(false);
  await app.press("id:brand");
  expect(app.shows("id:brand-egg")).toBe(true);

  // The swim starts a frame later.
  await app.clock?.runFor(200);
  expect(app.shows("id:brand-egg")).toBe(true);

  // And the fish leaves after its four seconds.
  await app.clock?.runFor(4200);
  expect(app.shows("id:brand-egg")).toBe(false);
});

test("quick unlock arms a keychain PIN behind Touch ID", async () => {
  const app = await open("./App.tsx", {
    ...desktop,
    modules: {
      "surffish-nsh-native": {
        "Keychain.read": () => null,
        "Keychain.store": () => undefined,
        "Keychain.touchId": () => true,
      },
    },
  });

  await app.press("label:Settings");
  // Nothing armed yet: the setup row offers to arm a PIN.
  expect(app.shows("id:quick-unlock-setup")).toBe(true);
  await app.press("id:quick-unlock-setup");
  await app.type("id:quick-unlock-pin", "1234");
  await app.press("label:Save PIN");
  // Armed: the row unlocks Bramble behind Touch ID.
  expect(app.shows("id:quick-unlock")).toBe(true);
  expect(app.texts()).toContain("Quick unlock armed.");
  await app.press("id:quick-unlock");
});

test("omnibox keywords route to their engine", async () => {
  const app = await open("./App.tsx", desktop);
  const input = "id:omnibox";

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
  await app.press("label:Settings");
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
  await app.press("label:Settings");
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
  await app.press("label:Settings");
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

  // The Settings row toggles the mode.
  await app.press("label:Settings");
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
  const app = await open("./App.tsx", desktop);
  const input = "id:omnibox";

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

  // Defaults: the frame's buttons are all on the band; the near-miss
  // buttons (Electron's Reading List / History / Extensions / Downloads /
  // Cast slots) wait hidden.
  expect(app.shows("id:toolbar-home")).toBe(true);
  expect(app.shows("id:toolbar-reading")).toBe(false);
  expect(app.shows("id:toolbar-mute")).toBe(false);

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

  await app.press("label:Settings");
  await app.type("id:settings-search", "toolbar");
  expect(app.texts()).toContain("NAVIGATION");

  // Hiding Home removes it from the band; showing it again restores its
  // slot (it comes back between Reload and Reader, as it was).
  await app.press("id:toolbar-hide-home");
  expect(app.shows("id:toolbar-home")).toBe(false);
  await app.press("id:toolbar-hide-home");
  expect(app.shows("id:toolbar-home")).toBe(true);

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
    "reading",
    "mute",
    "history",
    "extensions",
    "downloads",
  ]);

  // Hide Home once more, close Settings and reopen the app: the stored
  // layout applies on hydration.
  await app.press("id:toolbar-hide-home");
  await app.waitUntil(() => storedHidden().includes("home"));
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
  await app.press("label:Settings");
  await app.type("id:settings-search", "toolbar");
  await app.press("id:toolbar-hide-reading");
  expect(app.shows("id:toolbar-reading")).toBe(true);
  await app.press("label:Close settings");
  await app.press("id:toolbar-reading");
  expect(app.layout("id:shelf-panel")?.width ?? 0).toBeGreaterThan(0);
  expect(app.texts()).toContain("READING");

  // Right-clicking a toolbar button offers the layout's items; hiding it
  // there takes it off the band.
  await app.rightClick("id:toolbar-theme");
  const menu = app.menu()?.map((entry) => entry.label) ?? [];
  expect(menu).toContain("Hide Theme switch");
  expect(menu).toContain("Move left");
  await app.chooseMenuItem("Hide Theme switch");
  expect(app.shows("id:toolbar-theme")).toBe(false);

  // The settings row shows it again.
  await app.press("label:Settings");
  await app.type("id:settings-search", "toolbar");
  await app.press("id:toolbar-hide-theme");
  expect(app.shows("id:toolbar-theme")).toBe(true);
});

test("the diagnostics section reports the frame's state", async () => {
  const app = await open("./App.tsx", desktop);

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
  expect(app.texts()).toContain("DIAGNOSTICS");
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
  const app = await open("./App.tsx", { ...desktop, clock: {} });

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
  const app = await open("./App.tsx", { ...desktop, clock: {} });
  await app.press("label:Pin tabs panel");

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
  const app = await open("./App.tsx", { ...desktop, clock: {} });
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
  await app.press("id:split-toggle");
  await app.press("label:Settings");
  await app.press("label:Sleep tabs 5 minutes");
  await app.press("label:Close settings");
  await app.clock?.runFor(6 * 60_000);
  expect(app.texts()).toContain("Tab slept — select it to wake");
  await app.press("label:Pin tabs panel");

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
  // instance restores it — under a fresh tab id, since the restored list
  // replaces the default tab — and its first finished load consumes it too.
  await app.nativeEvent("id:page-1", "wakeState", {
    url: "https://example.org/",
    state: { x: 0, y: 1280, fields: [] },
  });
  expect(session()).toContain("1280");
  const app2 = await open("./App.tsx", {
    ...desktop,
    storage: { "surffish.session": session() },
  });
  await app2.waitUntil(() => app2.shows("id:page-2"), { timeout: 6000 });
  await app2.nativeEvent("id:page-2", "navigation", {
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
  const app = await open("./App.tsx", desktop);
  const input = "id:omnibox";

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
  await app.press("label:Settings");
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
  await app2.press("label:Settings");
  await app2.type("id:settings-search", "external");
  expect(app2.texts()).toContain("1 sites allowed");
});

test("a fullscreen page clears the frame's overlays out of its way", async () => {
  const app = await open("./App.tsx", desktop);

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
  const app = await open("./App.tsx", desktop);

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
  await app.press("label:Settings");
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
  await app.press("label:Settings");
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
  await app.press("label:Settings");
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
  await app.press("label:Settings");
  await app.type("id:settings-search", "kill switch");
  await app.press("label:Proxy kill switch");
  await app.press("label:Close settings");
  expect(app.shows("id:proxy-down-bar")).toBe(false);
  await app.press("label:Settings");
  await app.type("id:settings-search", "kill switch");
  await app.press("label:Proxy kill switch");
  await app.press("label:Close settings");
  expect(app.shows("id:proxy-down-bar")).toBe(true);

  // The diagnostics report the guard with the connection line.
  await app.press("label:Settings");
  await app.clear("id:settings-search");
  await app.type("id:settings-search", "diagnostics");
  expect(
    app.texts().some((text) => text.includes("kill switch blocking")),
  ).toBe(true);
});

test("site routes list, validate, remove and persist", async () => {
  const app = await open("./App.tsx", desktop);
  await app.press("label:Settings");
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
  await app2.press("label:Settings");
  await app2.type("id:settings-search", "routes");
  expect(app2.texts()).toContain("direct.test · Proxy (SSH)");
  expect(app2.texts()).not.toContain("*.example.com · Direct");
});

test("screen sharing asks per prompt and marks the sharing tab", async () => {
  const app = await open("./App.tsx", desktop);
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
  await app.press("label:Pin tabs panel");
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
