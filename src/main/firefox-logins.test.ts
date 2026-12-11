import { createCipheriv } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  firefoxDecryptField,
  firefoxKey,
  firefoxLogins,
  PrimaryPasswordError,
  type Key4,
} from "./firefox-logins";

// A key4.db made by NSS itself (certutil -N --empty-password), and two
// fields its PK11SDR_Encrypt locked, as Firefox locks logins.json.
const key4: Key4 = {
  globalSalt: Buffer.from("MgyuL1aXzn6BV0R9NhTuwHv2AOk=", "base64"),
  check: Buffer.from(
    "MIGBMG0GCSqGSIb3DQEFDTBgMEEGCSqGSIb3DQEFDDA0BCDAfzuz9269iLDVpcbg681rbrkvs4ojxFlvpnpZrnTrMwIBAQIBIDAKBggqhkiG9w0CCTAbBglghkgBZQMEASoEDkyj0aFllaSvRoInLgZIBBAr3x/4B3NNs5KsOQzaS1NS",
    "base64",
  ),
  keys: [
    Buffer.from(
      "MIGRMG0GCSqGSIb3DQEFDTBgMEEGCSqGSIb3DQEFDDA0BCCxSb5dtu6F2YPBY01ppHOHfDzyIXZBWfmjpdxE3aDwBgIBAQIBIDAKBggqhkiG9w0CCTAbBglghkgBZQMEASoEDtB4ncgdrn17IXyBaE6wBCAFPjT4ISAkYZGLiKkX+5j52fpdB8b0pdFhal4guyl2zA==",
      "base64",
    ),
  ],
};
const USER =
  "MEIEEPgAAAAAAAAAAAAAAAAAAAEwFAYIKoZIhvcNAwcECKyWv7eQrHRpBBgxqtxzpbBc1BOcaMX5krw3cPlv+P/N9cw=";
const PASS = "MDoEEPgAAAAAAAAAAAAAAAAAAAEwFAYIKoZIhvcNAwcECJbVet8O3K6RBBCWd5DXR56RyVDm2hlqKai6";

// The same, locked with the primary password "secret".
const locked: Key4 = {
  globalSalt: Buffer.from("r/NFHe2dkwnoIf5XhN3mxnrtT8c=", "base64"),
  check: Buffer.from(
    "MIGCMG4GCSqGSIb3DQEFDTBhMEIGCSqGSIb3DQEFDDA1BCD/Hxp/3u9dpqaiAUec/AUmay+ne6tOOFifMDEmI23FUQICJxACASAwCgYIKoZIhvcNAgkwGwYJYIZIAWUDBAEqBA7ihljUw2jNykS78YaSjQQQ5bGqzh4tMXWdC70onMeRuw==",
    "base64",
  ),
  keys: [],
};

/** A field as newer Firefox locks it: AES-256-CBC. */
function aesField(key: Buffer, text: string): string {
  const iv = Buffer.alloc(16, 7);
  const c = createCipheriv("aes-256-cbc", key.subarray(0, 32), iv);
  const data = Buffer.concat([c.update(text), c.final()]);
  const der = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag, body.length]), body]);
  const aesOid = Buffer.from([0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x01, 0x2a]);
  return der(
    0x30,
    Buffer.concat([
      der(0x04, Buffer.alloc(16, 1)),
      der(0x30, Buffer.concat([der(0x06, aesOid), der(0x04, iv)])),
      der(0x04, data),
    ]),
  ).toString("base64");
}

describe("Firefox's saved logins", () => {
  it("opens logins.json with the key of key4.db", () => {
    const key = firefoxKey(key4);
    expect(firefoxDecryptField(USER, key)).toBe("alice@example.com");
    expect(firefoxDecryptField(PASS, key)).toBe('pässwörd "1"');
  });

  it("reads the logins of logins.json, leaving out HTTP authentication", () => {
    const key = firefoxKey(key4);
    const json = {
      logins: [
        {
          hostname: "https://example.com",
          encryptedUsername: USER,
          encryptedPassword: PASS,
          timeCreated: 5,
          timeLastUsed: 9,
        },
        { hostname: "https://realm.example", httpRealm: "x", encryptedPassword: PASS },
        { hostname: "chrome://FirefoxAccounts", encryptedPassword: PASS },
        { hostname: "https://broken.example", encryptedPassword: "AAAA" },
      ],
    };
    expect(firefoxLogins(json, key)).toEqual({
      logins: [
        {
          origin: "https://example.com",
          username: "alice@example.com",
          password: 'pässwörd "1"',
          created: 5,
          used: 9,
        },
      ],
      skipped: 3,
    });
  });

  it("opens fields locked with AES, as newer Firefox locks them", () => {
    const key = Buffer.alloc(32, 3);
    expect(firefoxDecryptField(aesField(key, "pw"), key)).toBe("pw");
  });

  it("tells when a primary password locks the profile", () => {
    expect(() => firefoxKey(locked)).toThrow(PrimaryPasswordError);
    expect(() => firefoxKey(locked, "secret")).toThrow("No key found");
  });
});
