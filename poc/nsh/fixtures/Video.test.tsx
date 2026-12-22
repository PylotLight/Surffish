import { expect, open, test } from "nsh/test";

// Real-host video check (`nsh test --target macos`): a local HTML5
// video (muted autoplay, so WebKit allows it) plays and the frame's
// playbackState poll must surface it — the contextual mute button
// appears for the playing tab, the same path YouTube exercises.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("a playing video surfaces the contextual mute button", async () => {
  const app = await open("../App.tsx", desktop);
  await app.wait(1500);
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-video-before.png",
    );
  } catch {
    // Headless runs draw nothing; the capture only runs with
    // `nsh test --target macos fixtures/Video.test.tsx`.
    return;
  }
  await app.keyboard.press("mod+l");
  await app.type("id:omnibox", "http://127.0.0.1:8920/video-page.html");
  await app.submit("id:omnibox");
  await app.waitUntil(() => app.shows("id:toolbar-mute"), {
    timeout: 20000,
  });
  await app.screenshot(
    "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-video.png",
  );
  expect(app.layout("id:toolbar-mute")).toBeTruthy();
});
