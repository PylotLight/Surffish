import { describe, expect, test } from "bun:test";
import {
  cursorOverSidebar,
  SIDEBAR_CURSOR_SLACK_PX,
} from "./sidebar-reveal-lock";

describe("cursorOverSidebar", () => {
  // The floating hover card is inset by the float gap (6px, == the slack) off
  // the window's left/top/bottom edges. A pointer parked all the way at those
  // edges must still count as over the sidebar — otherwise the opened card
  // moves away from a stationary pointer, a synthetic mouseleave hides it,
  // and the rail sliding back underneath re-reveals it, flashing in a loop.
  const floatCard = { x: 6, y: 56, width: 320, height: 700 };

  test("the left float gap counts as over the sidebar", () => {
    expect(cursorOverSidebar({ x: 0, y: 300 }, floatCard)).toBe(true);
    expect(cursorOverSidebar({ x: 5, y: 300 }, floatCard)).toBe(true);
    // Past the slack on the right is genuinely over the page.
    expect(
      cursorOverSidebar(
        { x: floatCard.x + floatCard.width + SIDEBAR_CURSOR_SLACK_PX, y: 300 },
        floatCard,
      ),
    ).toBe(false);
  });

  test("the top and bottom float gaps count as over the sidebar", () => {
    const top = floatCard.y - SIDEBAR_CURSOR_SLACK_PX;
    expect(cursorOverSidebar({ x: 100, y: top }, floatCard)).toBe(true);
    expect(cursorOverSidebar({ x: 100, y: top - 1 }, floatCard)).toBe(false);
    const bottom = floatCard.y + floatCard.height + SIDEBAR_CURSOR_SLACK_PX;
    expect(cursorOverSidebar({ x: 100, y: bottom - 1 }, floatCard)).toBe(true);
    expect(cursorOverSidebar({ x: 100, y: bottom }, floatCard)).toBe(false);
  });

  test("a docked/rail rect at the window edge behaves as before", () => {
    const rail = { x: 0, y: 50, width: 84, height: 750 };
    expect(cursorOverSidebar({ x: 0, y: 300 }, rail)).toBe(true);
    expect(cursorOverSidebar({ x: 83, y: 300 }, rail)).toBe(true);
    // The toolbar strip above the view is outside (beyond the slack).
    expect(cursorOverSidebar({ x: 10, y: 20 }, rail)).toBe(false);
  });

  test("an empty rect is never over", () => {
    expect(
      cursorOverSidebar({ x: 0, y: 0 }, { x: 0, y: 0, width: 0, height: 100 }),
    ).toBe(false);
    expect(
      cursorOverSidebar({ x: 0, y: 0 }, { x: 0, y: 0, width: 100, height: 0 }),
    ).toBe(false);
  });
});
