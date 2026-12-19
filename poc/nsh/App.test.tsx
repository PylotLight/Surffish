// `nsh test` runs this file in a headless runner it builds with the crate:
// the frame is TSX; the tab itself is Rust's `surffish.tab` component (a
// WKWebView with the shared extension controller and ad-block rules).
import { expect, open, test } from "nsh/test";

test("shows the browser frame", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("Load Bramble");
  expect(app.texts()).toContain("SSH proxy stopped");
});

test("rejects an invalid SOCKS port before starting SSH", async () => {
  const app = await open("./App.tsx");
  await app.setViewport(1100, 760);
  await app.clear("label:SSH target");
  await app.type("label:SSH target", "nas");
  await app.clear("label:SOCKS port");
  await app.type("label:SOCKS port", "65536");
  await app.press("label:Start SSH proxy");
  expect(app.texts()).toContain("Enter a port between 1 and 65535");
});
