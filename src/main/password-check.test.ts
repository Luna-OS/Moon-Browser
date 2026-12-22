import { describe, expect, it } from "vitest";
import { findLeaks } from "./password-check";

describe("the leak check", () => {
  // SHA-1("password") = 5BAA6 1E4C9B93F3F0682250B6CF8331B7EE68FD8
  const LEAKED = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";

  it("sends five characters of a hash and compares here", async () => {
    const asked: string[] = [];
    const r = await findLeaks(
      [
        { id: "a", password: "password" },
        { id: "b", password: "password" },
        { id: "c", password: "tK9-vPq2_mXz" },
      ],
      (url, headers) => {
        asked.push(url);
        expect(headers["Add-Padding"]).toBe("true");
        return Promise.resolve(`0000000000000000000000000000000000A:3\r\n${LEAKED}:10434004\r\n`);
      },
    );
    expect(r).toEqual({ leaked: ["a", "b"], checked: 3, incomplete: false });
    // Once per prefix, and nothing but the prefix.
    expect(asked).toHaveLength(2);
    for (const url of asked)
      expect(url).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/);
  });

  it("ignores padding and says when it couldn't ask", async () => {
    const pad = await findLeaks([{ id: "a", password: "password" }], () =>
      Promise.resolve(`${LEAKED}:0`),
    );
    expect(pad.leaked).toEqual([]);
    const off = await findLeaks([{ id: "a", password: "password" }], () =>
      Promise.reject(new Error("offline")),
    );
    expect(off).toEqual({ leaked: [], checked: 0, incomplete: true });
  });
});
