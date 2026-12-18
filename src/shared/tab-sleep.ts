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
