#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Builds the engine for the browser into web/src/wasm.
set -euo pipefail

version=0.2.131 # Must match crates/grainwright-wasm/Cargo.toml.
root=$(cd "$(dirname "$0")/.." && pwd)
bindgen=$root/.tools/bin/wasm-bindgen
optimize=$root/web/node_modules/.bin/wasm-opt

if [[ $("$bindgen" --version 2>/dev/null) != "wasm-bindgen $version" ]]; then
    # Kept inside the project, so other projects can use other versions.
    cargo install wasm-bindgen-cli --version "$version" --locked --root "$root/.tools"
fi
if [[ ! -x $optimize ]]; then
    echo "Run: npm ci --prefix web" >&2
    exit 1
fi

cd "$root"
cargo build --release --target wasm32-unknown-unknown -p grainwright-wasm
"$bindgen" --target web --out-dir web/src/wasm \
    target/wasm32-unknown-unknown/release/grainwright_wasm.wasm
file=web/src/wasm/grainwright_wasm_bg.wasm
# Only features that all supported browsers have. With --all-features, the
# optimizer writes files that browsers reject.
"$optimize" -O3 --enable-simd --enable-bulk-memory --enable-sign-ext \
    --enable-mutable-globals --enable-nontrapping-float-to-int \
    --enable-reference-types --enable-multivalue "$file" -o "$file"
echo "$file: $(wc -c <"$file") bytes, $(gzip -9c "$file" | wc -c) compressed"
