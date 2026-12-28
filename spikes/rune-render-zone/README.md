# SPIKE: Rune as the host-side renderer for Citadel App render zones

Throwaway spike code. It is not part of any workspace, CI job or bundle, commits no SDK API, and must
never be merged. The findings and the recommendation are in the draft PR description.

Rune is pinned at `anomalyco/rune@adaf72c0c38e92a4091b012e5a41cd6fbfb092d8` (MIT), with toolchain
1.99.1, as Rune itself pins it.

## What is here

| Path | What |
| --- | --- |
| `ui-tree/` | A prototype UI-tree message: `UiFrame { seq, ops: [Root \| Replace \| SetText] }` and `UiAction`. It includes the host's validator: a 256 KiB byte cap, a strict CBOR decode, at most 2048 nodes, depth 16, unique keys, plain text only (no controls or bidi overrides), and atomic apply. 8 unit tests, the negative cases included. |
| `calendar-app/` | The guest: a month view that sends a tree, then diffs. It is a wasm32-unknown-unknown module with an **empty import section**, so it has no host calls at all. 3 tests. |
| `zone-host/` | The host: `mount_zone(canvas_id, w, h, cpu_only, on_action, on_frame)` and `Zone::apply(bytes)`. Rust validates each frame before Rune sees it. `zone-snap` is the same view as a native binary, using Rune's `--snap` and `--tree`. |
| `harness/` | A page that loads Rune only when the app opens (dynamic `import()`), with the guest in a Web Worker. `probe.mjs` drives one engine, viewport and GPU mode in Playwright. |
| `evidence/` | The probe JSON for all 8 cells, 4 screenshots, and the headless PNG and element tree. |

## Reproduce

```sh
cd spikes/rune-render-zone
cargo test -p ui-tree -p calendar-app
harness/build.sh                      # prints raw / gzip-9 / brotli-11 sizes
python3 -m http.server 18431 --bind 127.0.0.1 -d harness
PATH=~/.nvm/versions/node/v20.20.2/bin:$PATH PLAYWRIGHT_DIR=<node_modules with playwright 1.59 + @axe-core/playwright> \
  HARNESS_URL=http://127.0.0.1:18431/index.html node harness/probe.mjs webkit 390 cpu /tmp/out
cargo build -p zone-host --bin zone-snap && RUNE_CPU_FIRST=only target/debug/zone-snap --snap out.png --size 390x760 --scale 2
```

To build offline: run `cargo vendor --locked <dir>`, then
`cargo build --frozen --config <the printed source-replacement config>`.

Manual Safari check (not automated): open the harness URL in Safari 26+, then click "Open calendar
app". The status line shows `WebGPU` or `CPU renderer`, and the first-content time.
