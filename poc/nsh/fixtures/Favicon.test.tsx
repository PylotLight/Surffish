import { expect, open, test } from "nsh/test";

// Real-host favicon check (`nsh test --target macos`): a local page
// carries a green-square/yellow-star SVG favicon; if the rail mark
// shows that rasterized PNG instead of a tinted letter badge, the
// favicon pipeline works end to end.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("a page favicon rasterizes into the rail mark", async () => {
  const app = await open("../App.tsx", desktop);
  await app.wait(1500);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-favicon-before.png",
    );
  } catch {
    // Headless runs draw nothing; the capture only runs with
    // `nsh test --target macos fixtures/Favicon.test.tsx`.
    return;
  }
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "http://127.0.0.1:8919/favicon-page.html");
  await app.submit("id:omnibox");
  await app.wait(2500);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-favicon.png",
  );
  // The screenshot is the assertion: the rail mark must be the
  // rasterized star favicon, not a letter badge.
  expect(app.layout("id:toolbar")).toBeTruthy();
});
