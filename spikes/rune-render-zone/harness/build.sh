#!/bin/sh
# SPIKE build: guest + Rune host -> harness/pkg. Needs wasm-bindgen 0.2.129 and wasm-opt.
# Offline after a first fetch (or with a vendored tree): pass --offline.
set -eu
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}" CARGO_INCREMENTAL=0
cargo build "$@" --release --target wasm32-unknown-unknown -p calendar-app -p zone-host --lib
out=harness/pkg
rm -rf "$out"
wasm-bindgen --target web --out-dir "$out" --no-typescript target/wasm32-unknown-unknown/release/zone_host.wasm
wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext \
  --enable-mutable-globals --enable-reference-types --enable-multivalue \
  "$out/zone_host_bg.wasm" -o "$out/zone_host_bg.wasm"
cp target/wasm32-unknown-unknown/release/calendar_app.wasm "$out/"
# Rune embeds a Latin/Greek/Cyrillic cut of Inter and fetches the full faces beside the JS.
fonts=$(cargo metadata "$@" --format-version 1 --filter-platform wasm32-unknown-unknown \
  | python3 -c 'import json,sys,os; m=json.load(sys.stdin); p=next(p for p in m["packages"] if p["name"]=="rune-text-fonts"); print(os.path.dirname(p["manifest_path"])+"/assets/web")')
cp "$fonts"/Inter-Regular.ttf "$fonts"/Inter-Medium.ttf "$fonts"/Inter-SemiBold.ttf "$out/"
for f in "$out"/zone_host_bg.wasm "$out"/zone_host.js "$out"/calendar_app.wasm "$out"/Inter-*.ttf; do
  printf '%-40s raw %9d  gzip-9 %9d  brotli-11 %9d\n' "$(basename "$f")" "$(wc -c <"$f")" "$(gzip -9c "$f" | wc -c)" "$(brotli -q 11 -c "$f" | wc -c)"
done
printf '%-40s brotli-11 %9d\n' "snippets/ (tar)" "$(tar cf - -C "$out" snippets | brotli -q 11 -c | wc -c)"
