import { describe, expect, test } from "bun:test";
import {
  clampShelfWidth,
  isPointerInRightRevealZone,
  isPointerOutsideShelfCard,
  isShelfVisible,
  normalizeShelfMode,
  SHELF_DEFAULT_WIDTH,
  SHELF_FLOAT_GAP,
  SHELF_FLOAT_RADIUS,
  SHELF_HEADER_HEIGHT,
  SHELF_MAX_WIDTH,
  SHELF_MIN_WIDTH,
  shelfFrameRight,
  shelfLayoutRects,
} from "./shelf";

describe("shelf pure logic", () => {
  test("normalizeShelfMode defaults to floating", () => {
    expect(normalizeShelfMode("docked")).toBe("docked");
    expect(normalizeShelfMode("floating")).toBe("floating");
    expect(normalizeShelfMode("invalid")).toBe("floating");
    expect(normalizeShelfMode(undefined)).toBe("floating");
  });

  test("clampShelfWidth respects min, max, and window gutter", () => {
    expect(clampShelfWidth(SHELF_DEFAULT_WIDTH, 1400)).toBe(
      SHELF_DEFAULT_WIDTH,
    );
    expect(clampShelfWidth(100, 1400)).toBe(SHELF_MIN_WIDTH);
    expect(clampShelfWidth(900, 1400)).toBe(SHELF_MAX_WIDTH);
    expect(clampShelfWidth(500, 420)).toBe(300);
    expect(clampShelfWidth(300, 80)).toBe(0);
  });

  test("isShelfVisible handles docked vs floating hover/pin/focus", () => {
    const panel = { id: "ext:abc" };
    expect(
      isShelfVisible({
        open: true,
        mode: "docked",
        pinned: false,
        hovered: false,
        focused: false,
        panel: null,
      }),
    ).toBe(false);
    expect(
      isShelfVisible({
        open: false,
        mode: "docked",
        pinned: true,
        hovered: true,
        focused: true,
        panel,
      }),
    ).toBe(false);
    expect(
      isShelfVisible({
        open: true,
        mode: "docked",
        pinned: false,
        hovered: false,
        focused: false,
        panel,
      }),
    ).toBe(true);
    expect(
      isShelfVisible({
        open: true,
        mode: "floating",
        pinned: false,
        hovered: false,
        focused: false,
        panel,
      }),
    ).toBe(false);
    expect(
      isShelfVisible({
        open: true,
        mode: "floating",
        pinned: false,
        hovered: true,
        focused: false,
        panel,
      }),
    ).toBe(true);
    expect(
      isShelfVisible({
        open: true,
        mode: "floating",
        pinned: true,
        hovered: false,
        focused: false,
        panel,
      }),
    ).toBe(true);
  });

  test("shelfFrameRight only reserves page space when visible and docked", () => {
    expect(
      shelfFrameRight({
        visible: true,
        mode: "docked",
        width: 360,
        windowWidth: 1200,
        fullscreen: false,
      }),
    ).toBe(360);
    expect(
      shelfFrameRight({
        visible: true,
        mode: "floating",
        width: 360,
        windowWidth: 1200,
        fullscreen: false,
      }),
    ).toBe(0);
    expect(
      shelfFrameRight({
        visible: true,
        mode: "docked",
        width: 360,
        windowWidth: 1200,
        fullscreen: true,
      }),
    ).toBe(0);
    expect(
      shelfFrameRight({
        visible: false,
        mode: "docked",
        width: 360,
        windowWidth: 1200,
        fullscreen: false,
      }),
    ).toBe(0);
  });

  test("shelfLayoutRects computes floating and docked rects", () => {
    const floating = shelfLayoutRects({
      windowWidth: 1200,
      windowHeight: 800,
      toolbarHeight: 50,
      width: 360,
      mode: "floating",
      visible: true,
      fullscreen: false,
    });
    expect(floating.floating).toBe(true);
    expect(floating.radius).toBe(SHELF_FLOAT_RADIUS);
    expect(floating.card).toEqual({
      x: 1200 - 360 - SHELF_FLOAT_GAP,
      y: 50 + SHELF_FLOAT_GAP,
      width: 360,
      height: 800 - 50 - SHELF_FLOAT_GAP * 2,
    });
    expect(floating.header).toEqual({
      x: floating.card.x,
      y: floating.card.y,
      width: 360,
      height: SHELF_HEADER_HEIGHT,
    });
    expect(floating.content).toEqual({
      x: floating.card.x,
      y: floating.card.y + SHELF_HEADER_HEIGHT,
      width: 360,
      height: floating.card.height - SHELF_HEADER_HEIGHT,
    });

    const docked = shelfLayoutRects({
      windowWidth: 1200,
      windowHeight: 800,
      toolbarHeight: 50,
      width: 360,
      mode: "docked",
      visible: true,
      fullscreen: false,
    });
    expect(docked.floating).toBe(false);
    expect(docked.radius).toBe(0);
    expect(docked.card).toEqual({
      x: 1200 - 360,
      y: 50,
      width: 360,
      height: 750,
    });
  });

  test("pointer reveal and outside-card checks", () => {
    expect(
      isPointerInRightRevealZone({ windowX: 1190, windowWidth: 1200 }),
    ).toBe(true);
    expect(
      isPointerInRightRevealZone({ windowX: 1100, windowWidth: 1200 }),
    ).toBe(false);

    const card = { x: 834, y: 56, width: 360, height: 738 };
    expect(
      isPointerOutsideShelfCard({ windowX: 500, windowY: 300, card }),
    ).toBe(true);
    expect(
      isPointerOutsideShelfCard({ windowX: 900, windowY: 300, card }),
    ).toBe(false);
  });
});
