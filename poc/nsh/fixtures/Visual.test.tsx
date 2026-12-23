import { expect, open, test } from "nsh/test";

// Visual validation on the real AppKit host (`nsh test --target macos`):
// captures the drawn window so a human (or the agent reading the PNG)
// can judge the frame, rail panel and New Tab directly.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("capture frame, rail panel and new tab", async () => {
  const app = await open("../App.tsx", desktop);
  await app.wait(1500);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-default.png",
    );
  } catch {
    // Headless runs draw nothing; the capture only runs with
    // `nsh test --target macos fixtures/Visual.test.tsx`.
    return;
  }
  await app.hover("id:toolbar");
  await app.wait(700);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-band.png",
  );
  await app.hover("id:vertical-tabs");
  await app.wait(400);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-rail.png",
  );
  await app.press("id:rail-panel-pin");
  await app.wait(300);
  await app.hover("id:toolbar");
  await app.wait(700);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-rail-expanded.png",
  );
  await app.wait(400);
  await app.press("label:Close panel");
  await app.wait(300);
  await app.keyboard.press("mod+t");
  await app.wait(1200);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-newtab.png",
  );
  await app.press("id:toolbar-overflow");
  await app.chooseMenuItem("Settings");
  await app.wait(400);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-settings.png",
  );
  await app.press("label:Close settings");
  await app.wait(300);
  await app.press("id:shelf-toggle");
  await app.wait(400);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-shelf.png",
  );
  await app.press("id:shelf-toggle");
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "https://example.org");
  await app.submit("id:omnibox");
  await app.wait(1500);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-web.png",
  );
  // The mid-swipe slide itself needs the native gesture (headless
  // `nativeEvent` drives it in the suite); the store check follows.
  // The Chrome Web Store opens from the puzzle piece and stays on its
  // own domain — the myaccount redirect the old build hit is a failure.
  await app.press("id:toolbar-extensions");
  await app.chooseMenuItem("Chrome Web Store");
  await app.wait(3000);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-store-live.png",
  );
  expect(app.value("id:omnibox") ?? "").toContain("chromewebstore.google.com");
  expect(app.layout("id:toolbar")).toBeTruthy();
});

test("capture a populated new tab: labelled rows, deduped visits, forecast cards", async () => {
  // Seeded with the plastering case: pinned DuckDuckGo/Yahoo plus
  // history with repeated and www.-variant visits. The capture must
  // show Pinned and Most visited as separate one-row groups with no
  // duplicate hosts, and weather as cards under the clock.
  const app = await open("../App.tsx", {
    ...desktop,
    storage: {
      "surffish.newtab.showlabels": '"true"',
      "surffish.bookmarks": JSON.stringify([
        { url: "https://duckduckgo.com/", title: "DuckDuckGo", pinned: true },
        { url: "https://www.yahoo.com/", title: "Yahoo", pinned: true },
      ]),
      "surffish.history": JSON.stringify([
        { url: "https://www.duckduckgo.com/?q=1", title: "DuckDuckGo", at: 9 },
        { url: "https://www.google.com/search?q=1", title: "Google", at: 8 },
        { url: "https://www.youtube.com/watch?v=1", title: "YouTube", at: 7 },
        { url: "https://duckduckgo.com/?q=2", title: "DuckDuckGo", at: 6 },
        { url: "https://google.com/search?q=2", title: "Google", at: 5 },
        { url: "https://www.yahoo.com/news", title: "Yahoo", at: 4 },
        { url: "https://www.youtube.com/watch?v=2", title: "YouTube", at: 3 },
        { url: "https://www.duckduckgo.com/?q=3", title: "DuckDuckGo", at: 2 },
        { url: "https://google.com/search?q=3", title: "Google", at: 1 },
        { url: "https://example.org/", title: "Example", at: 0 },
      ]),
    },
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
              time: ["2026-12-22", "2026-12-23", "2026-12-24"],
              temperature_2m_max: [20, 19, 21],
              temperature_2m_min: [11, 10, 12],
              weathercode: [61, 0, 3],
              precipitation_probability_max: [42, 5, 10],
            },
          }),
        },
    },
  });
  await app.wait(2000);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-newtab-seeded.png",
    );
  } catch {
    return; // headless: skip
  }
  expect(app.shows("id:newtab")).toBe(true);
  expect(app.texts()).toContain("Pinned");
  expect(app.texts()).toContain("Most visited");
  expect(app.texts()).not.toContain("newtab-search");
});
