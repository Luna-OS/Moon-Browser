// Builds Luma Shield's engine (native/shield, Rust) into out/native/shield.node.
//
// On macOS it is one universal module for Apple Silicon and Intel, as both
// Mac apps are packaged from the same out/. Elsewhere it is built for this
// machine (x64 Windows and Linux, as released).
//
// Needs Rust (https://rustup.rs). Cargo only rebuilds what changed.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const crate = resolve(root, "native/shield");
const out = resolve(root, "out/native/shield.node");
const name =
  { win32: "luma_shield.dll", darwin: "libluma_shield.dylib" }[process.platform] ??
  "libluma_shield.so";

function cargo(args) {
  execFileSync("cargo", ["build", "--release", "--locked", ...args], {
    cwd: crate,
    stdio: "inherit",
  });
}

mkdirSync(dirname(out), { recursive: true });

if (process.platform === "darwin") {
  const targets = ["aarch64-apple-darwin", "x86_64-apple-darwin"];
  execFileSync("rustup", ["target", "add", ...targets], { stdio: "inherit" });
  for (const target of targets) cargo(["--target", target]);
  execFileSync(
    "lipo",
    [
      "-create",
      "-output",
      out,
      ...targets.map((t) => resolve(crate, "target", t, "release", name)),
    ],
    { stdio: "inherit" },
  );
} else {
  cargo([]);
  copyFileSync(resolve(crate, "target/release", name), out);
}
console.log(`Luma Shield engine: ${out}`);
