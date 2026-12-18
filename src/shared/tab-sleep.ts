import type { BrowserTabSleep } from "./types";

/**
 * Why a tab is asleep, for the moon's tooltip in the sidebar:
 * - `restored`: not loaded since Surffish started (session restore, reopened from the archive);
 * - `idle`: the timed sleep (Settings → Tabs) after `minutes` in the background;
 * - `memory`: the memory saver discarded it while memory was tight;
 * - `manual`: Hibernate/Suspend Tab, Hibernate Other Tabs, Task Manager;
 * - `crashed`: its page process went away while it was in the background.
 */
export function describeTabSleep(sleep: BrowserTabSleep | undefined): string {
  switch (sleep?.reason) {
    case "idle":
      return sleep.minutes
        ? `Slept after ${formatSleepMinutes(sleep.minutes)} in the background`
        : "Slept after being in the background";
    case "memory":
      return "Put to sleep early by memory saver (memory was low)";
    case "manual":
      return "Hibernated by you";
    case "crashed":
      return "Page process ended in the background";
    case "restored":
    default:
      return "Not loaded since Surffish started";
  }
}

function formatSleepMinutes(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

/** Restored tabs never woke up this run: shown fainter than tabs Surffish put to sleep. */
export function isRestoredSleep(sleep: BrowserTabSleep | undefined): boolean {
  return !sleep || sleep.reason === "restored";
}

/**
 * Whether a tab's page counts as on screen: the active tab or another pane of its split, as long
 * as its window is not hidden/minimized. Every mini-window tab counts on screen even when tucked
 * away, so a mini collection keeps playing and is never slept or archived.
 */
export function tabIsOnScreen(input: {
  mini: boolean;
  windowOffScreen?: boolean;
  active: boolean;
  inActiveSplit?: boolean;
}): boolean {
  if (input.mini) return true;
  if (input.windowOffScreen) return false;
  return input.active || Boolean(input.inActiveSplit);
}

/** Inputs for the timed sleep rule (shared/tab-sleep.ts). */
export interface TimedSleepInput {
  minutes: number;
  hasView: boolean;
  extensionPage: boolean;
  pdfEditor: boolean;
  onScreen: boolean;
  inactiveSince: number | null;
}

/**
 * Whether the timed sleep timer may be armed for a tab. Editor and extension tabs hold state
 * that cannot be reloaded, and a tab on screen (including the active tab of a visible window)
 * never sleeps on the timer.
 */
export function timedSleepApplies(input: TimedSleepInput): boolean {
  return (
    input.minutes > 0 &&
    input.hasView &&
    !input.extensionPage &&
    !input.pdfEditor &&
    !input.onScreen &&
    input.inactiveSince !== null
  );
}

/** How long after leaving the screen a tab sleeps (0 when its interval has already passed). */
export function timedSleepDelayMs(
  minutes: number,
  inactiveSince: number,
  now: number,
): number {
  return Math.max(0, minutes * 60_000 - (now - inactiveSince));
}

/**
 * How long a tab stays frozen (page lifecycle frozen: timers/network halted, view and state kept)
 * before the timed sleep discards it. Long enough that flipping back is an instant thaw, short
 * enough that a frozen tab does not hold its renderer forever when memory is tight. The memory
 * saver uses the same grace for its freeze-then-discard path.
 */
export const TAB_FREEZE_GRACE_MS = 15 * 60_000;

/** On battery, timed sleep never waits longer than this (the user's shorter choice wins). */
export const BATTERY_SLEEP_CAP_MINUTES = 5;

/**
 * The sleep interval that applies right now: on battery the timer is capped (a background tab's
 * timers and sockets cost charge), otherwise the user's setting stands. "Never" (0) stays never.
 */
export function effectiveSleepMinutes(
  minutes: number,
  onBattery: boolean,
): number {
  if (!onBattery || minutes <= 0) return minutes;
  return Math.min(minutes, BATTERY_SLEEP_CAP_MINUTES);
}

/** Extra delay step when timers are re-armed together (system resume): each tab waits its turn. */
export const RESUME_STAGGER_STEP_MS = 250;
/** The re-arm spread never delays a tab more than this after a resume/battery switch. */
export const RESUME_STAGGER_MAX_MS = 10_000;

/** Stagger for the tab at `index` in a re-arm sweep (0, 250 ms, 500 ms, …, capped). */
export function resumeStaggerMs(index: number): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  return Math.min(
    Math.floor(index) * RESUME_STAGGER_STEP_MS,
    RESUME_STAGGER_MAX_MS,
  );
}
