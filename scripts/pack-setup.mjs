// Luma Setup for Windows: the setup window (installer/, built with cargo)
// with Luma's regular installer appended, which it runs silently. The end of
// the file tells the setup where that installer is and how big Luma gets:
//   [setup.exe][installer.exe][installer length u64][installed size u64]["LUMAPAY1"]
//
//   node scripts/pack-setup.mjs <setup.exe> <installer.exe> <win-unpacked dir> <out.exe>
import { createReadStream, createWriteStream, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const [setup, installer, unpacked, out] = process.argv.slice(2);
if (!out) {
  console.error("usage: pack-setup.mjs <setup.exe> <installer.exe> <win-unpacked> <out.exe>");
  process.exit(1);
}

function folderSize(dir) {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    total += e.isDirectory() ? folderSize(p) : statSync(p).size;
  }
  return total;
}

const size = statSync(installer).size;
const installed = folderSize(unpacked);
const file = createWriteStream(out);
await pipeline(createReadStream(setup), file, { end: false });
await pipeline(createReadStream(installer), file, { end: false });
const trailer = Buffer.alloc(24);
trailer.writeBigUInt64LE(BigInt(size), 0);
trailer.writeBigUInt64LE(BigInt(installed), 8);
trailer.write("LUMAPAY1", 16, "latin1");
await new Promise((resolve, reject) => file.end(trailer, (err) => (err ? reject(err) : resolve())));
console.log(
  `${out}: ${(statSync(out).size / 1e6).toFixed(1)} MB (installs ${(installed / 1e6).toFixed(0)} MB)`,
);
