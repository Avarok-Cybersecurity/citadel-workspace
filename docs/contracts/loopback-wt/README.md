# Loopback WebTransport (feat/loopback-wt)

How a hosted page reaches the agent on the same machine: WebTransport on UDP 127.0.0.1, under a
certificate the agent mints and rotates, pinned by hash. Kept with the code so the contract, the
decisions and the checks outlive the branch.

| File | What |
|---|---|
| `CONTRACT.md` | The wire contract: endpoint, admission, frames, announcements, files, schedule, the TCP native path and legacy bridge |
| `PR-NOTES.md` | Security notes, rotation, native path, bridge removal plan, recovery state, deployment, evidence, decisions |
| `harness/run-transport.mjs` | Real browsers (Chromium, WebKit, Firefox) against `wt_test_agent`: connect, frames, stored pair, switch, stale, CSP |
| `harness/run-app.mjs` | The built UI (`citadel-workspaces/dist`) against the shipped agent binary: link, fragment strip, stored-first, recovery state |
| `harness/safari-snippet.js`, `verify-snippet.mjs` | A console snippet for a real Safari, and its check in WebKit |
| `controls/` | Negative controls: each breaks one guard, runs the test that should catch it, expects red, restores byte-for-byte |

Running (from this directory; every run uses a throwaway port and a scratch data dir, never 12345):

- `node harness/run-transport.mjs [chromium|webkit|firefox]`, after
  `cargo build -p citadel-internal-service-connector --features webtransport --example wt_test_agent`
  in `citadel-internal-service/`. The page bundle is built from `harness/page-entry.ts` each run.
- `node harness/run-app.mjs [engine]`, after `npx vite build` in `citadel-workspaces/` and a debug
  build of `citadel-workspace-internal-service`. Needs `openssl` (a per-run page certificate).
- `python3 -I controls/run_controls.py [name filter]`, `controls/ui_unit_controls.py`;
  `controls/ui_controls.py apply|restore` around a UI build for the app harness.

Screenshots and the bundle go to the temp dir. Binary paths assume the default `target/` dirs.
