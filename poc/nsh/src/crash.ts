import type { CrashRecord } from "./types";

/** Auto-reloads allowed inside the window before the frame stops and leaves
 *  the crash screen up. */
const MAX_AUTO_RELOADS = 2;

const CRASH_LOOP_WINDOW_MS = 60_000;

export const emptyCrashRecord = (): CrashRecord => ({
  crashes: [],
  autoReloads: [],
});

function recentTimes(times: readonly number[], now: number): number[] {
  return times.filter(
    (time) => now - time < CRASH_LOOP_WINDOW_MS && time <= now,
  );
}

export function recordCrash(record: CrashRecord, now: number): CrashRecord {
  return {
    crashes: [...recentTimes(record.crashes, now), now],
    autoReloads: recentTimes(record.autoReloads, now),
  };
}

export function recordAutoReload(
  record: CrashRecord,
  now: number,
): CrashRecord {
  return {
    crashes: recentTimes(record.crashes, now),
    autoReloads: [...recentTimes(record.autoReloads, now), now],
  };
}

/** A page that crashes on load would loop forever; stop after a couple of
 *  tries per minute. */
export function canAutoReload(record: CrashRecord, now: number): boolean {
  return recentTimes(record.autoReloads, now).length < MAX_AUTO_RELOADS;
}

/** Electron's crash reasons; WebKit reports none with the process
 *  termination, so the bare "crashed" is the only one the PoC reaches. */
const CRASH_REASONS: Record<string, string> = {
  crashed: "the page crashed",
  oom: "it ran out of memory",
  killed: "the page process was stopped",
  "abnormal-exit": "the page process exited unexpectedly",
  "launch-failed": "the page process could not start",
  "integrity-failure": "a code integrity check failed",
  "memory-eviction": "the system reclaimed its memory",
  "clean-exit": "the page process exited",
};

export function crashReasonLabel(reason: string): string {
  return CRASH_REASONS[reason] ?? "the page process stopped";
}
