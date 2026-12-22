import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  importOtp,
  makeAccount,
  otpauthOf,
  parseMigration,
  parseOtpauth,
} from "./otp";

// "Hello!\xde\xad\xbe\xef" — the secret of the example in Google's Key URI documentation.
const HELLO = "JBSWY3DPEHPK3PXP";

describe("base32", () => {
  it("round-trips and ignores spaces, case and padding", () => {
    const bytes = base32Decode("jbsw y3dp ehpk 3pxp==")!;
    expect(Array.from(bytes)).toEqual([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef]);
    expect(base32Encode(bytes)).toBe(HELLO);
    expect(base32Decode("NOT-BASE32!")).toBeNull();
  });
});

describe("otpauth links", () => {
  it("reads Google's example", () => {
    const a = parseOtpauth(
      "otpauth://totp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXP&issuer=Example",
    );
    expect(a).toEqual({
      type: "totp",
      issuer: "Example",
      account: "alice@google.com",
      secret: HELLO,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      counter: 0,
    });
    expect(parseOtpauth(otpauthOf(a!))).toEqual(a);
  });

  it("keeps the options and refuses what can't make codes", () => {
    const a = parseOtpauth(
      `otpauth://hotp/ACME%20Co:john?secret=${HELLO}&algorithm=SHA256&digits=8&counter=7`,
    );
    expect(a).toMatchObject({ type: "hotp", issuer: "ACME Co", algorithm: "SHA256", digits: 8 });
    expect(a?.counter).toBe(7);
    expect(parseOtpauth("otpauth://totp/x?secret=AAAA")).toBeNull(); // too short
    expect(parseOtpauth(`otpauth://totp/x?secret=${HELLO}&digits=5`)).toBeNull();
    expect(parseOtpauth(`otpauth://totp/x?secret=${HELLO}&algorithm=MD5`)).toBeNull();
    expect(parseOtpauth(`https://example.com/?secret=${HELLO}`)).toBeNull();
    expect(makeAccount({ secret: HELLO, period: 0 })).toBeNull();
  });
});

describe("Google Authenticator's export", () => {
  const MIGRATION =
    "otpauth-migration://offline?data=CjYKCkhlbGxvId6tvu8SGUV4YW1wbGU6YWxpY2VAZXhhbXBsZS5jb20aB0V4YW1wbGUgASgBMAIKJQoUAAECAwQFBgcICQoLDA0ODxAREhMSA2JvYhoAIAIoAjABOAUQARgBIAA%3D";

  it("reads every account", () => {
    const list = parseMigration(MIGRATION)!;
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      type: "totp",
      issuer: "Example",
      account: "alice@example.com",
      secret: HELLO,
      algorithm: "SHA1",
      digits: 6,
    });
    expect(list[1]).toMatchObject({
      type: "hotp",
      issuer: "",
      account: "bob",
      algorithm: "SHA256",
      digits: 8,
      counter: 5,
    });
  });

  it("survives broken data", () => {
    expect(parseMigration("otpauth-migration://offline?data=%%%")).toBeNull();
    expect(parseMigration("otpauth-migration://offline?data=CgQKAg")).toBeNull(); // cut off
    expect(parseMigration("otpauth-migration://offline?data=CgISAA%3D%3D")).toEqual([]); // no secret
  });
});

describe("imports", () => {
  it("reads Proton Authenticator's export", () => {
    const proton = JSON.stringify({
      version: 1,
      entries: [
        {
          id: "1",
          content: {
            uri: `otpauth://totp/Proton:me@proton.me?secret=${HELLO}&issuer=Proton`,
            entry_type: "Totp",
            name: "me@proton.me",
          },
          note: "",
        },
      ],
    });
    const r = importOtp(proton);
    expect(r.error).toBeUndefined();
    expect(r.accounts).toMatchObject([{ issuer: "Proton", account: "me@proton.me" }]);
  });

  it("reads Aegis' plain export and refuses encrypted ones", () => {
    const aegis = {
      version: 1,
      db: {
        entries: [
          {
            type: "totp",
            name: "me",
            issuer: "Aegis",
            info: { secret: HELLO, algo: "SHA512", digits: 8, period: 60 },
          },
        ],
      },
    };
    expect(importOtp(JSON.stringify(aegis)).accounts).toMatchObject([
      { issuer: "Aegis", algorithm: "SHA512", digits: 8, period: 60 },
    ]);
    expect(importOtp(JSON.stringify({ ...aegis, db: "c2VjcmV0" })).error).toMatch(/encrypted/);
    expect(importOtp(JSON.stringify({ encrypted: true, salt: "x", content: "y" })).error).toMatch(
      /encrypted/,
    );
  });

  it("reads lists of links and says when there's nothing", () => {
    const r = importOtp(
      `otpauth://totp/A:a?secret=${HELLO}\n\notpauth://totp/B:b?secret=${HELLO}&period=60`,
    );
    expect(r.accounts.map((a) => a.issuer)).toEqual(["A", "B"]);
    expect(importOtp("hello").error).toBeTruthy();
    expect(importOtp("{not json").error).toMatch(/JSON/);
  });
});

describe("which site an account is for", () => {
  it("matches the site it was set up on, or its issuer's name", async () => {
    const { accountMatches, pageKeys } = await import("./otp");
    expect(pageKeys("login.github.com")).toEqual({ site: "github.com", name: "github" });
    expect(pageKeys("www.bbc.co.uk")).toEqual({ site: "bbc.co.uk", name: "bbc" });
    expect(pageKeys("localhost")?.site).toBe("localhost");
    expect(accountMatches({ issuer: "GitHub", site: "github.com" }, "github.com")).toBe(true);
    expect(accountMatches({ issuer: "GitHub", site: "github.com" }, "evil.com")).toBe(false);
    expect(accountMatches({ issuer: "GitHub" }, "github.com")).toBe(true);
    expect(accountMatches({ issuer: "GitHub, Inc." }, "github.com")).toBe(true);
    expect(accountMatches({ issuer: "Git" }, "github.com")).toBe(false);
    expect(accountMatches({ issuer: "" }, "github.com")).toBe(false);
    // An issuer's name on another site doesn't count when it was set up somewhere.
    expect(accountMatches({ issuer: "github", site: "github.com" }, "github.evil.com")).toBe(false);
  });
});

describe("no code for lookalikes", () => {
  it("needs the exact name", async () => {
    const { accountMatches } = await import("./otp");
    expect(accountMatches({ issuer: "Microsoft" }, "micro.com")).toBe(false);
    expect(accountMatches({ issuer: "Microsoft" }, "microsoft.com")).toBe(true);
    expect(accountMatches({ issuer: "github.com" }, "github.com")).toBe(true);
    expect(accountMatches({ issuer: "GitHub" }, "githubb.com")).toBe(false);
  });
});

describe("which fields want a two-factor code", () => {
  it("knows sign-in codes from gift cards and vouchers", async () => {
    const { looksLikeCodeField } = await import("./otp");
    const f = (words: string, maxLength = -1, context = "", autocomplete = "") =>
      looksLikeCodeField({ words, maxLength, context, autocomplete });
    // Epic's gift card page: "Code eingeben", no length, under "Einlösen deiner Geschenkkarte".
    expect(
      f(
        "Code eingeben",
        -1,
        "Einlösen deiner Geschenkkarte Gib den 16-stelligen Code ein. Einlösen",
      ),
    ).toBe(false);
    expect(f("code", 6, "Redeem a gift card")).toBe(false);
    expect(f("Gutscheincode", 8)).toBe(false);
    expect(f("promo code", 6)).toBe(false);
    expect(f("captcha code", 6)).toBe(false);
    // "Code" alone needs a code's length.
    expect(f("code")).toBe(false);
    expect(f("code", 16)).toBe(false);
    expect(f("code", 6)).toBe(true);
    // Clear words count without a length, and with context.
    expect(f("Authenticator code")).toBe(true);
    expect(f("otp")).toBe(true);
    expect(f("Bestätigungscode")).toBe(true);
    expect(f("code", -1, "Enter the code from your authenticator app")).toBe(true);
    expect(f("anything", -1, "", "one-time-code")).toBe(true);
    // Numbers of other kinds.
    expect(f("phone verification code", 6)).toBe(false);
    expect(f("zip code", 6)).toBe(false);
    // A 2FA page mentioning the phone is still one.
    expect(f("2fa code", 6, "Open the authenticator app on your phone")).toBe(true);
  });
});
