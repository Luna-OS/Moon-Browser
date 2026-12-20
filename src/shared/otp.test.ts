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
