import { describe, expect, it } from "vitest";
import {
  isPrivateAddress,
  mergeBookmarks,
  mergeReading,
  mergeTombstones,
  parseSyncMessage,
  SYNC_VERSION,
} from "./sync";

describe("sync's data", () => {
  it("takes only well-formed messages, and only web addresses", () => {
    expect(parseSyncMessage(null)).toBeNull();
    expect(parseSyncMessage({ v: 99, from: { id: "abcdefgh" } })).toBeNull();
    expect(parseSyncMessage({ v: SYNC_VERSION, from: { id: "x" } })).toBeNull();
    const m = parseSyncMessage({
      v: SYNC_VERSION,
      from: { id: "phone-1234", name: "Pixel" },
      time: 5,
      bookmarks: [
        { url: "https://moon.example/", title: "Moon", addedAt: 1 },
        { url: "javascript:alert(1)", title: "x" },
        { url: "file:///etc/passwd", title: "x" },
        "junk",
      ],
      tabs: [{ url: "https://a.example/", title: "A" }],
    });
    expect(m?.bookmarks).toEqual([{ url: "https://moon.example/", title: "Moon", addedAt: 1 }]);
    expect(m?.tabs).toHaveLength(1);
    expect(m?.reading).toEqual([]);
  });

  it("merges bookmarks: each address once, removals win when newer", () => {
    const merged = mergeBookmarks(
      [
        { url: "https://a.example/", title: "A", addedAt: 10 },
        { url: "https://b.example/", title: "B", addedAt: 10 },
      ],
      [
        { url: "https://a.example/", title: "A newer", addedAt: 20 },
        { url: "https://c.example/", title: "C", addedAt: 30 },
      ],
      [
        { url: "https://b.example/", at: 15 },
        // Removed before it was added again: it stays.
        { url: "https://c.example/", at: 5 },
      ],
    );
    expect(merged.map((b) => b.url)).toEqual(["https://a.example/", "https://c.example/"]);
    expect(merged[0].title).toBe("A newer");
  });

  it("keeps an entry read where either side read it", () => {
    const merged = mergeReading(
      [{ url: "https://r.example/", title: "R", excerpt: "", addedAt: 10, readAt: 0 }],
      [{ url: "https://r.example/", title: "R", excerpt: "Moon", addedAt: 10, readAt: 50 }],
      [],
    );
    expect(merged).toEqual([
      { url: "https://r.example/", title: "R", excerpt: "Moon", addedAt: 10, readAt: 50 },
    ]);
  });

  it("forgets old removals and keeps the latest of each", () => {
    const day = 86_400_000;
    const now = 100 * day;
    const t = mergeTombstones(
      [{ url: "https://a.example/", at: now - day }],
      [
        { url: "https://a.example/", at: now - 2 * day },
        { url: "https://old.example/", at: now - 90 * day },
      ],
      now,
    );
    expect(t).toEqual([{ url: "https://a.example/", at: now - day }]);
  });

  it("answers only the private network", () => {
    for (const ip of ["192.168.1.5", "10.0.0.2", "172.20.1.1", "::ffff:192.168.0.9", "fd00::1"])
      expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "2001:db8::1", "::ffff:1.1.1.1"])
      expect(isPrivateAddress(ip)).toBe(false);
  });
});
