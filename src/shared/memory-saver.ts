/**
 * Memory saver: which background tabs to put to sleep when Luma as a whole
 * uses more memory than it should, so a handful of heavy pages can't bog
 * down a laptop before the usual "sleep after" time runs out.
 */

/** A tab that may be put to sleep, with what its page uses. */
export interface SleepCandidate {
  id: number;
  /** When the user last looked at it (ms since the epoch). */
  lastActive: number;
  /** Memory of the page's process, in KB (0 if unknown). */
  memoryKB: number;
}

/** A tab just left keeps its page this long, however tight memory is. */
export const MEMORY_SAVER_GRACE_MS = 2 * 60_000;

/**
 * How much memory Luma may use (KB) before background tabs go to sleep: a
 * fifth of the machine's RAM, at least 1 GB, at most 4 GB.
 */
export function memoryBudgetKB(totalRamKB: number): number {
  const GB = 1024 * 1024;
  return Math.min(4 * GB, Math.max(1 * GB, Math.round(totalRamKB * 0.2)));
}

/**
 * The tabs to put to sleep, longest unused first, until Luma's use falls
 * under the budget. Tabs used in the last couple of minutes are left alone.
 */
export function tabsToSleepForMemory(
  candidates: SleepCandidate[],
  usedKB: number,
  budgetKB: number,
  now: number,
): number[] {
  if (usedKB <= budgetKB) return [];
  const out: number[] = [];
  let used = usedKB;
  const oldestFirst = candidates
    .filter((c) => now - c.lastActive >= MEMORY_SAVER_GRACE_MS)
    .sort((a, b) => a.lastActive - b.lastActive);
  for (const c of oldestFirst) {
    if (used <= budgetKB) break;
    out.push(c.id);
    used -= c.memoryKB;
  }
  return out;
}
