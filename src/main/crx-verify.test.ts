import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyCrx } from "./crx-verify";

const varint = (n: number): Buffer => {
  const bytes: number[] = [];
  while (n > 127) {
    bytes.push((n & 127) | 128);
    n >>>= 7;
  }
  return Buffer.from([...bytes, n]);
};
const field = (n: number, value: Buffer): Buffer =>
  Buffer.concat([varint(n * 8 + 2), varint(value.length), value]);

const rsa = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const der = (key: KeyObject) => key.export({ format: "der", type: "spki" });
const sha = (data: Buffer) => createHash("sha256").update(data).digest();

const developer = rsa();
const store = generateKeyPairSync("ec", { namedCurve: "P-256" });
const other = rsa();
const storeHash = sha(der(store.publicKey)).toString("hex");
const zip = Buffer.from("PK the archive");

function crx(
  keys: { publicKey: KeyObject; privateKey: KeyObject }[],
  { id = sha(der(developer.publicKey)).subarray(0, 16), archive = zip, version = 3 } = {},
): Buffer {
  const data = field(1, id);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  const signed = Buffer.concat([Buffer.from("CRX3 SignedData\0"), size, data, zip]);
  const header = Buffer.concat([
    ...keys.map((k) =>
      field(
        k.publicKey.asymmetricKeyType === "ec" ? 3 : 2,
        Buffer.concat([field(1, der(k.publicKey)), field(2, sign("sha256", signed, k.privateKey))]),
      ),
    ),
    field(10000, data),
  ]);
  const start = Buffer.alloc(12);
  start.write("Cr24", "latin1");
  start.writeUInt32LE(version, 4);
  start.writeUInt32LE(header.length, 8);
  return Buffer.concat([start, header, archive]);
}

describe("verifyCrx", () => {
  it("takes a package signed by its developer and the store", () => {
    expect(() => verifyCrx(crx([developer, store]), storeHash)).not.toThrow();
  });

  it("refuses a package that was changed", () => {
    const changed = crx([developer, store], { archive: Buffer.from("PK another one") });
    expect(() => verifyCrx(changed, storeHash)).toThrow("signature is wrong");
  });

  it("refuses a package without the store's signature", () => {
    expect(() => verifyCrx(crx([developer]), storeHash)).toThrow("Chrome Web Store");
    expect(() => verifyCrx(crx([developer, store]))).toThrow("Chrome Web Store");
  });

  it("refuses a package under another extension's ID", () => {
    expect(() => verifyCrx(crx([other, store]), storeHash)).toThrow("its own key");
    expect(() => verifyCrx(crx([developer, store], { id: Buffer.alloc(16) }), storeHash)).toThrow(
      "its own key",
    );
  });

  it("refuses the old format and broken files", () => {
    expect(() => verifyCrx(crx([developer, store], { version: 2 }), storeHash)).toThrow("format");
    expect(() => verifyCrx(Buffer.from("PK"), storeHash)).toThrow("format");
    const good = crx([developer, store]);
    expect(() => verifyCrx(good.subarray(0, 200), storeHash)).toThrow("header");
    const long = Buffer.from(good);
    long.writeUInt32LE(0xffffffff, 8);
    expect(() => verifyCrx(long, storeHash)).toThrow("header");
    expect(() => verifyCrx(crx([]), storeHash)).toThrow("its own key");
  });
});
