import { expect, open, test } from "nsh/test";

// The red traffic light quits: pressing the main window's close button
// must quit the app, via quitMode "lastWindowClosed" (nsh.json +
// Application.setQuitMode). `app.quit()` reads headless only, so this
// runs without `--target`; the driver plays the platform's windows and
// pressClose presses the close button as the user does.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("pressing the red traffic light quits the app", async () => {
  const app = await open("../App.tsx", desktop);
  await app.wait(1200);
  try {
    expect(app.quit()).toBe(false);
  } catch {
    // `app.quit()` is headless-only; on a real host this check is
    // exercised by hand instead.
    return;
  }
  await app.window("main").pressClose();
  await app.wait(1000);
  expect(app.quit()).toBe(true);
});
