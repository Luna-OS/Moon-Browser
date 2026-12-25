import { readFileSync, renameSync } from "node:fs";
import { rename } from "node:fs/promises";

/**
 * Puts a finished temporary file in place of the real one. On Windows that
 * fails while anything has the real one open for a moment — a virus scanner,
 * a backup, the search index — so it is tried again until they let go. An
 * error elsewhere, or one that stays, is thrown.
 */

/** Waits between tries, in milliseconds: four seconds in all. */
const WAITS = [10, 25, 50, 100, 200, 400, 800, 1000, 1400];
/** The same while Luma can't do anything else meanwhile: under half a second. */
const WAITS_SYNC = [5, 10, 20, 40, 80, 120, 200];

const heldOpen = (err: unknown): boolean =>
  process.platform === "win32" &&
  ["EPERM", "EACCES", "EBUSY"].includes((err as NodeJS.ErrnoException | null)?.code ?? "");

export async function replaceFile(tmp: string, target: string): Promise<void> {
  for (const wait of WAITS) {
    try {
      return await rename(tmp, target);
    } catch (err) {
      if (!heldOpen(err)) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return rename(tmp, target);
}

/** Holds everything up for `ms`: only for the moments nothing else could go on. */
const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/**
 * Reads a file at start-up, when Luma would go on without it: one held open
 * for a moment is waited for, up to two seconds.
 */
export function readFileSettledSync(file: string): Buffer {
  for (const wait of [...WAITS_SYNC, 300, 500, 700]) {
    try {
      return readFileSync(file);
    } catch (err) {
      if (!heldOpen(err)) throw err;
    }
    pause(wait);
  }
  return readFileSync(file);
}

export function replaceFileSync(tmp: string, target: string): void {
  for (const wait of WAITS_SYNC) {
    try {
      return renameSync(tmp, target);
    } catch (err) {
      if (!heldOpen(err)) throw err;
    }
    pause(wait);
  }
  renameSync(tmp, target);
}
