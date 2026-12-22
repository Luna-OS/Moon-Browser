import { describe, expect, it } from "vitest";
import { PAGE_METHODS } from "./ipc";

describe("Luma's own pages", () => {
  it("all may read the settings, which bring their language and theme", () => {
    for (const [page, methods] of Object.entries(PAGE_METHODS))
      expect(methods, page).toContain("settings.get");
  });

  it("only the two-factor page touches the codes", () => {
    for (const [page, methods] of Object.entries(PAGE_METHODS))
      if (page !== "authenticator")
        expect(
          methods.filter((m) => m.startsWith("otp.") && m !== "otp.status"),
          page,
        ).toEqual([]);
  });
});
