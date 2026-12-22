/**
 * Whether saved passwords are in known leaks, asked of Have I Been Pwned
 * (only when the person clicks "Check for leaks"). No password leaves this
 * computer, nor its hash: the service gets the first 5 of the SHA-1's 40
 * characters, which hundreds of passwords share, answers with every leaked
 * hash that starts so, and Luma compares here. The answers are padded
 * (Add-Padding), so their size says nothing to a listener either.
 */
import { createHash } from "node:crypto";
import type { LeakCheck } from "@shared/password-tools";

const RANGE = "https://api.pwnedpasswords.com/range/";
const AT_ONCE = 6;

export type FetchText = (url: string, headers: Record<string, string>) => Promise<string>;

export async function findLeaks(
  logins: readonly { id: string; password: string }[],
  fetchText: FetchText,
): Promise<LeakCheck> {
  const bySuffix = new Map<string, Map<string, string[]>>();
  for (const l of logins) {
    if (!l.password) continue;
    const hash = createHash("sha1").update(l.password, "utf8").digest("hex").toUpperCase();
    const group = bySuffix.get(hash.slice(0, 5)) ?? new Map<string, string[]>();
    const suffix = hash.slice(5);
    group.set(suffix, [...(group.get(suffix) ?? []), l.id]);
    bySuffix.set(hash.slice(0, 5), group);
  }
  const leaked: string[] = [];
  let checked = 0;
  let incomplete = false;
  const queue = [...bySuffix];
  const work = async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const [prefix, group] = next;
      try {
        const text = await fetchText(RANGE + prefix, { "Add-Padding": "true" });
        for (const line of text.split("\n")) {
          const [suffix, count] = line.trim().split(":");
          // Padding lines have a count of 0.
          if (Number(count) > 0) leaked.push(...(group.get(suffix) ?? []));
        }
        checked += [...group.values()].reduce((n, ids) => n + ids.length, 0);
      } catch {
        incomplete = true;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return { leaked, checked, incomplete };
}
