#!/usr/bin/env bash
# Luma Setup (installer/) for macOS: one program for Apple Silicon and
# Intel, which the Mac app carries as its update window
# (Contents/Resources/luma-update, see electron-builder.yml).
set -euo pipefail
cd "$(dirname "$0")/.."
rustup target add aarch64-apple-darwin x86_64-apple-darwin
for t in aarch64-apple-darwin x86_64-apple-darwin; do
  cargo build --release --manifest-path installer/Cargo.toml --target "$t"
done
mkdir -p installer/target/universal
lipo -create -output installer/target/universal/luma-setup \
  installer/target/aarch64-apple-darwin/release/luma-setup \
  installer/target/x86_64-apple-darwin/release/luma-setup
lipo -archs installer/target/universal/luma-setup
