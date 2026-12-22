/**
 * Strong passwords made here, and weak or reused ones found. Everything runs
 * on this computer; looking for leaked ones is in main/password-check.ts.
 */

// Without the ones easily mixed up (l, I, 1, O, 0), for the day it is typed.
const SETS = [
  "abcdefghijkmnopqrstuvwxyz",
  "ABCDEFGHJKLMNPQRSTUVWXYZ",
  "23456789",
  "-_.!*",
] as const;
const ALL = SETS.join("");
export const GENERATED_LENGTH = 20;

/** A random index below `n`, every one as likely (no modulo bias). */
function below(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** A random password with letters of both cases, digits and a symbol (which most sites want). */
export function generatePassword(length = GENERATED_LENGTH): string {
  const n = Math.max(8, Math.min(64, Math.floor(length)));
  const chars = SETS.map((set) => set[below(set.length)]);
  while (chars.length < n) chars.push(ALL[below(ALL.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = below(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

const COMMON =
  /pass(wor[dt])?|passwort|qwert[yz]?|asdf|letmein|welcome|willkommen|admin|iloveyou|ichliebedich|hallo|hello|monkey|dragon|master|football|fussball|sunshine|princess|schatz|sommer|winter|summer|login|geheim|secret|changeme|abc|test/gi;

/**
 * Roughly how many bits a guesser has to try (an upper estimate: long runs,
 * sequences and the words everyone uses count for little).
 */
export function passwordBits(password: string): number {
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 30;
  if (!pool) return 0;
  // A common word is one guess among a few thousand, as two characters.
  // … and so is a year.
  const s = password.replace(COMMON, "\u0001\u0001").replace(/(19|20)\d\d/g, "\u0002");
  let units = 0;
  for (let i = 0; i < s.length; i++) {
    const step = i ? s.charCodeAt(i) - s.charCodeAt(i - 1) : NaN;
    const before = i > 1 ? s.charCodeAt(i - 1) - s.charCodeAt(i - 2) : NaN;
    // "aaaa", "1234", "dcba": from the third on, nothing new.
    units += Math.abs(step) <= 1 && step === before ? 0.1 : 1;
  }
  return units * Math.log2(pool);
}

/** Below this, a stolen password database gives the password away quickly. */
export const WEAK_BITS = 45;

export const isWeak = (password: string) => passwordBits(password) < WEAK_BITS;

export interface PasswordCheck {
  /** IDs of logins whose password is easily guessed. */
  weak: string[];
  /** IDs of logins whose password is used on another site, too. */
  reused: string[];
}

export function checkPasswords(
  logins: readonly { id: string; origin: string; password: string }[],
): PasswordCheck {
  const sites = new Map<string, Set<string>>();
  for (const l of logins) {
    const set = sites.get(l.password) ?? new Set();
    set.add(l.origin);
    sites.set(l.password, set);
  }
  return {
    weak: logins.filter((l) => isWeak(l.password)).map((l) => l.id),
    reused: logins.filter((l) => (sites.get(l.password)?.size ?? 0) > 1).map((l) => l.id),
  };
}

export interface LeakCheck {
  /** IDs of logins whose password is in a known leak. */
  leaked: string[];
  checked: number;
  /** Some couldn't be looked up (no connection). */
  incomplete: boolean;
}
