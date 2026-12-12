import { describe, expect, it } from "vitest";
import { MEMORY_SAVER_GRACE_MS, memoryBudgetKB, tabsToSleepForMemory } from "./memory-saver";

const GB = 1024 * 1024;
const MB = 1024;

describe("memory saver", () => {
  it("allows a fifth of RAM, between 1 and 4 GB", () => {
    expect(memoryBudgetKB(4 * GB)).toBe(1 * GB);
    expect(memoryBudgetKB(8 * GB)).toBe(Math.round(1.6 * GB));
    expect(memoryBudgetKB(64 * GB)).toBe(4 * GB);
  });

  it("does nothing while Luma stays under budget", () => {
    expect(
      tabsToSleepForMemory([{ id: 1, lastActive: 0, memoryKB: 500 * MB }], GB, GB, 1e9),
    ).toEqual([]);
  });

  it("puts the longest unused tabs to sleep until under budget", () => {
    const now = 10 * 60_000;
    const tabs = [
      { id: 1, lastActive: 3 * 60_000, memoryKB: 300 * MB },
      { id: 2, lastActive: 1 * 60_000, memoryKB: 300 * MB },
      { id: 3, lastActive: 2 * 60_000, memoryKB: 300 * MB },
    ];
    expect(tabsToSleepForMemory(tabs, GB + 500 * MB, GB, now)).toEqual([2, 3]);
  });

  it("spares a tab the user just left", () => {
    const now = 10 * 60_000;
    const tabs = [{ id: 1, lastActive: now - MEMORY_SAVER_GRACE_MS + 1, memoryKB: GB }];
    expect(tabsToSleepForMemory(tabs, 2 * GB, GB, now)).toEqual([]);
  });
});
