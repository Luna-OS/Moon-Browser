/**
 * Checks the signatures of an extension package (CRX3) the way Chrome does
 * for the Web Store, before anything in it is unpacked: every signature in
 * its header must be right, one has to be made with the key the extension's
 * ID comes from, and one with the Web Store's own key. A package that was
 * changed on its way, or that didn't come from the store, is refused.
 *
 * scripts/build-electron.mjs puts the check into electron-chrome-web-store,
 * which downloads, installs and updates the extensions.
 */
import { createHash, createPublicKey, verify } from "node:crypto";

/** SHA-256 of the Chrome Web Store's public key (Chromium's crx_verifier.cc). */
const STORE_KEY_HASH = "61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf";
/** Chromium's limit for the header; it holds only keys and signatures. */
const MAX_HEADER = 1 << 20;

interface Proof {
  algorithm: "rsa" | "ec";
  key: Buffer;
  signature: Buffer;
}

/** The length-delimited fields of a protobuf message; others are skipped. */
function* fields(message: Buffer): Generator<[number, Buffer]> {
  let at = 0;
  const varint = (): number => {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      if (at >= message.length) throw new Error("Invalid CRX header");
      const byte = message[at++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
    throw new Error("Invalid CRX header");
  };
  while (at < message.length) {
    const tag = varint();
    const type = tag & 7;
    if (type === 0) varint();
    else if (type === 2) {
      const length = varint();
      if (length > message.length - at) throw new Error("Invalid CRX header");
      yield [tag >>> 3, message.subarray(at, at + length)];
      at += length;
    } else throw new Error("Invalid CRX header");
  }
}

function proof(algorithm: Proof["algorithm"], message: Buffer): Proof {
  const found = new Map(fields(message));
  const key = found.get(1);
  const signature = found.get(2);
  if (!key || !signature) throw new Error("Invalid CRX header");
  return { algorithm, key, signature };
}

/** Throws unless the package's signatures are all right. */
export function verifyCrx(file: Buffer, storeKeyHash = STORE_KEY_HASH): void {
  if (file.length < 12 || file.toString("latin1", 0, 4) !== "Cr24" || file.readUInt32LE(4) !== 3)
    throw new Error("Invalid CRX format");
  const headerSize = file.readUInt32LE(8);
  if (headerSize > MAX_HEADER || headerSize > file.length - 12)
    throw new Error("Invalid CRX header");
  const archive = file.subarray(12 + headerSize);

  const proofs: Proof[] = [];
  let signedData: Buffer | undefined;
  for (const [field, value] of fields(file.subarray(12, 12 + headerSize))) {
    if (field === 2) proofs.push(proof("rsa", value));
    else if (field === 3) proofs.push(proof("ec", value));
    else if (field === 10000) signedData = value;
  }
  const id = signedData && new Map(fields(signedData)).get(1);
  if (!signedData || id?.length !== 16) throw new Error("Invalid CRX signed data");

  const size = Buffer.alloc(4);
  size.writeUInt32LE(signedData.length);
  const signed = Buffer.concat([
    Buffer.from("CRX3 SignedData\0", "latin1"),
    size,
    signedData,
    archive,
  ]);
  let fromDeveloper = false;
  let fromStore = false;
  for (const { algorithm, key, signature } of proofs) {
    const publicKey = createPublicKey({ key, format: "der", type: "spki" });
    if (
      publicKey.asymmetricKeyType !== algorithm ||
      !verify("sha256", signed, publicKey, signature)
    )
      throw new Error("The extension's signature is wrong");
    const hash = createHash("sha256").update(key).digest();
    if (hash.subarray(0, 16).equals(id)) fromDeveloper = true;
    if (hash.toString("hex") === storeKeyHash) fromStore = true;
  }
  if (!fromDeveloper) throw new Error("The extension isn't signed with its own key");
  if (!fromStore) throw new Error("The extension isn't signed by the Chrome Web Store");
}
