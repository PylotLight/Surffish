import assert from "node:assert/strict";
import test from "node:test";
import {
  describeTabSleep,
  effectiveSleepMinutes,
  resumeStaggerMs,
  tabIsOnScreen,
  timedSleepApplies,
  timedSleepDelayMs,
} from "./tab-sleep.ts";

test("battery sleep respects never and shorter user settings", () => {
  assert.equal(effectiveSleepMinutes(0, true), 0);
  assert.equal(effectiveSleepMinutes(1, true), 1);
  assert.equal(effectiveSleepMinutes(30, true), 5);
  assert.equal(effectiveSleepMinutes(30, false), 30);
  assert.equal(resumeStaggerMs(0), 0);
  assert.equal(resumeStaggerMs(1), 250);
  assert.equal(resumeStaggerMs(1000), 10_000);
});

test("active and split-pane tabs count on screen, unless their window is hidden", () => {
  assert.equal(
    tabIsOnScreen({ mini: false, active: true, inActiveSplit: false }),
    true,
  );
  assert.equal(
    tabIsOnScreen({ mini: false, active: false, inActiveSplit: true }),
    true,
  );
  assert.equal(
    tabIsOnScreen({ mini: false, active: false, inActiveSplit: false }),
    false,
  );
  assert.equal(
    tabIsOnScreen({
      mini: false,
      windowOffScreen: true,
      active: true,
      inActiveSplit: true,
    }),
    false,
  );
});

test("mini-window tabs always count on screen, even tucked away", () => {
  assert.equal(
    tabIsOnScreen({
      mini: true,
      windowOffScreen: true,
      active: false,
      inActiveSplit: false,
    }),
    true,
  );
});

test("timed sleep skips visible, editor, extension and sleeping tabs", () => {
  const base = {
    minutes: 30,
    hasView: true,
    extensionPage: false,
    pdfEditor: false,
    onScreen: false,
    inactiveSince: 1000,
  };
  assert.equal(timedSleepApplies(base), true);
  assert.equal(timedSleepApplies({ ...base, minutes: 1 }), true);
  assert.equal(timedSleepApplies({ ...base, minutes: 0 }), false);
  assert.equal(timedSleepApplies({ ...base, hasView: false }), false);
  assert.equal(timedSleepApplies({ ...base, extensionPage: true }), false);
  assert.equal(timedSleepApplies({ ...base, pdfEditor: true }), false);
  assert.equal(timedSleepApplies({ ...base, onScreen: true }), false);
  assert.equal(timedSleepApplies({ ...base, inactiveSince: null }), false);
});

test("timed sleep delay counts from when the tab left the screen", () => {
  assert.equal(timedSleepDelayMs(1, 0, 10_000), 50_000);
  assert.equal(timedSleepDelayMs(5, 0, 400_000), 0);
  assert.equal(
    describeTabSleep({ reason: "idle", minutes: 1 }),
    "Slept after 1 min in the background",
  );
});
