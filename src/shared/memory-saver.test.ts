import { describe, expect, test } from "bun:test";
import {
  discardOrder,
  discardsPerCheck,
  type DiscardCandidate,
} from "./memory-saver";

describe("memory saver discard order", () => {
  const candidate = (
    id: string,
    inactiveSince: number,
    memoryMB: number | null,
  ): DiscardCandidate => ({
    id,
    inactiveSince,
    memoryMB,
    live: true,
    onScreen: false,
    audible: false,
    pinned: false,
    protected: false,
  });

  test("uses recency normally and size under critical pressure", () => {
    const tabs = [candidate("old", 1, 50), candidate("large", 2, 500)];
    expect(discardOrder(tabs, 1000, 0).map((tab) => tab.id)).toEqual([
      "old",
      "large",
    ]);
    expect(
      discardOrder(tabs, 1000, 0, { heavyFirst: true }).map((tab) => tab.id),
    ).toEqual(["large", "old"]);
    expect(discardsPerCheck("critical")).toBeGreaterThan(
      discardsPerCheck("system"),
    );
  });

  test("never selects protected tabs and orders unknown sizes by recency", () => {
    const tabs = [
      candidate("unknown", 2, null),
      candidate("older", 1, null),
      { ...candidate("pinned", 0, 1000), pinned: true },
      { ...candidate("audible", 0, 1000), audible: true },
      { ...candidate("visible", 0, 1000), onScreen: true },
    ];
    expect(
      discardOrder(tabs, 1000, 0, { heavyFirst: true }).map((tab) => tab.id),
    ).toEqual(["older", "unknown"]);
  });
});
