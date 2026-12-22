import { expect, open, test } from "nsh/test";

// Many-tabs soak on the real AppKit host (`nsh test --target macos`):
// opens 20 real WebKit tabs on a local fixture page, then idles. The
// host's RSS/CPU is sampled from the shell while the idle wait runs.
// Headless runs draw nothing and stub TabWeb, so they skip.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;
const URL = "http://127.0.0.1:8917/soak.html";

test("twenty tabs idle quietly", async () => {
  const app = await open("../App.tsx", desktop);
  await app.wait(1200);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-soak-start.png",
    );
  } catch {
    return;
  }
  for (let i = 1; i < 20; i++) {
    await app.keyboard.press("mod+t");
    await app.wait(300);
    await app.keyboard.press("mod+l");
    await app.type("id:omnibox", URL);
    await app.submit("id:omnibox");
    await app.wait(350);
  }
  expect(app.layout("id:page-20")).toBeTruthy();
  // Idle soak: the host is sampled from the shell during this wait.
  await app.wait(600000);
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-soak.png",
  );
  expect(app.layout("id:page-20")).toBeTruthy();
}, 900000);
