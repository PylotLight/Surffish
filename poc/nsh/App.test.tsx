// `nsh test` runs this file in a headless runner it builds with the crate:
// the frame is TSX; the tab itself is Rust's `surffish.tab` component (a
// WKWebView with the shared extension controller and ad-block rules).
import { expect, open, test } from "nsh/test";

test("shows the browser frame", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("Load Bramble");
});
