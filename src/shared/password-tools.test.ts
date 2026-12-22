import { describe, expect, it } from "vitest";
import { checkPasswords, generatePassword, isWeak } from "./password-tools";

describe("strong passwords", () => {
  it("are long, mixed and never the same", () => {
    const made = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const p = generatePassword();
      expect(p).toHaveLength(20);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[0-9]/);
      expect(p).toMatch(/[-_.!*]/);
      expect(isWeak(p)).toBe(false);
      made.add(p);
    }
    expect(made.size).toBe(300);
    expect(generatePassword(12)).toHaveLength(12);
    expect(generatePassword(3)).toHaveLength(8);
  });
});

describe("the password check", () => {
  it("finds weak ones", () => {
    for (const p of [
      "",
      "123456",
      "password1",
      "Passwort123!",
      "aaaaaaaaaaaa",
      "12345678901234",
      "Sommer2024!",
    ])
      expect(isWeak(p), p).toBe(true);
    for (const p of ["tK9-vPq2_mXz", "korb lampe wolke fahrrad", "correct horse battery staple"])
      expect(isWeak(p), p).toBe(false);
  });

  it("finds ones used on several sites, not several names on one", () => {
    const l = (id: string, origin: string, password: string) => ({ id, origin, password });
    const r = checkPasswords([
      l("a", "https://a.example", "tK9-vPq2_mXz"),
      l("b", "https://b.example", "tK9-vPq2_mXz"),
      l("c", "https://c.example", "another-Fine_1x"),
      l("d", "https://c.example", "another-Fine_1x"),
      l("e", "https://e.example", "hallo123"),
    ]);
    expect(r.reused).toEqual(["a", "b"]);
    expect(r.weak).toEqual(["e"]);
  });
});
