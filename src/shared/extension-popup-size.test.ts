import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  clampExtensionPopupSize,
  extensionPopupSize,
} from "./extension-popup-size.ts";

test("popup height follows the body, not the viewport-filling html element", () => {
  // Yomitan: body is `height: max-content` (~130px) while html fills an 800x600 viewport.
  const size = extensionPopupSize({
    viewportWidth: 800,
    htmlWidth: 800,
    htmlHeight: 600,
    bodyWidth: 178,
    bodyBottom: 130,
    marginX: 0,
    marginBottom: 0,
  });
  assert.deepEqual(size, { width: 178, height: 130 });
});

test("popup width shrink-wraps a body that fills the viewport", () => {
  const size = extensionPopupSize({
    viewportWidth: 800,
    htmlWidth: 800,
    htmlHeight: 120,
    bodyWidth: 800,
    bodyBottom: 120,
    shrinkWrappedBodyWidth: 320,
    marginX: 10,
    marginBottom: 5,
  });
  assert.deepEqual(size, { width: 330, height: 125 });
});

test("body margins are included in both dimensions", () => {
  assert.deepEqual(
    extensionPopupSize({
      viewportWidth: 800,
      htmlWidth: 800,
      htmlHeight: 600,
      bodyWidth: 200,
      bodyBottom: 100,
      marginX: 20,
      marginBottom: 8,
    }),
    { width: 220, height: 108 },
  );
});

test("missing measurements fall back to html dimensions", () => {
  assert.deepEqual(extensionPopupSize(null), { width: 800, height: 600 });
  assert.deepEqual(extensionPopupSize({}), { width: 800, height: 600 });
});

test("popup size is clamped to the supported popup bounds", () => {
  assert.deepEqual(
    clampExtensionPopupSize({ bodyWidth: 2000, bodyBottom: 1 }),
    {
      width: 800,
      height: 25,
    },
  );
  // A missing body box falls back to the html height (600) before clamping.
  assert.deepEqual(clampExtensionPopupSize({ bodyWidth: 1, bodyBottom: -50 }), {
    width: 25,
    height: 600,
  });
});
