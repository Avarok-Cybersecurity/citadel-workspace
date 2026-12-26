# Implementation plan

Part of the [0.13 design](README.md). One batched release. Sizes are estimates from reading
the code maps, not from a prototype: S is days for one implementer, M about a week, L two to
three weeks, XL more. Nothing here has been started.

## Shape

- **One integration branch, `release/0.13`, and one mega PR into master.** Each workstream has
  its own branch and opens a PR into `release/0.13`, never into master.
- **WP-A is the exception.** It ships first on the 0.12 line, to master, as an ordinary release.
- **Implementers are Opus agents; each workstream is reviewed by a Fable reviewer before its PR
  merges into the integration branch** (gates below).
- One cargo target directory per worktree; `CARGO_BUILD_JOBS=4` and `vitest --maxWorkers=4`;
  full suites only as a workstream's final gate; check free disk before build-heavy work.

## Workstreams

| WP | Scope | Size | Depends on |
|---|---|---|---|
| Pre | Pin production artefacts; record frames; measure edges per seat | S | — |
| WP-A | Phase A page and bridge agent, on the 0.12 protocol | L | Pre |
| WP0 | Splits only, by exact piecewise copy | M | — |
| WP1 | Types, 96-byte header, version peek, constants, greeting, `*_SINCE` deletion | M | WP0 |
| WP2 | Identity, handshake, credentials, directory, enrolment, mail keys | XL | WP1 |
| WP3 | Streams, credit, control journal, scheduler, path model, carriers, wt-edge | XL | WP1 |
| WP4 | Pair edges, routes, moves, group seats | L | WP2, WP3 |
| WP5 | Account log, server kernel, migration pass, DO, limits | XL | WP2, WP3 |
| WP6 | Agent | XL | WP4, WP5 |
| WP7 | Page | XL | WP6 (types from WP1 early) |
| WP8 | Upgrade jobs, canary probe, cohort rollout job | L | WP-A; grows with WP5–WP7 |

```
Pre ─→ WP-A ─────────────────────────────────────────────→ (ships on 0.12)
WP0 ─→ WP1 ─┬─→ WP2 ─┬─→ WP4 ─┐
            └─→ WP3 ─┤        ├─→ WP6 ─→ WP7 ─→ mega PR ready
                     └─→ WP5 ─┘
WP8 runs alongside from WP-A onward and is the last gate.
```

WP2 and WP3 run in parallel. WP4 and WP5 run in parallel. WP7 can start its deletions and the
per-tab socket against a stub node as soon as WP1's types are generated.

## File ownership

Two implementers never edit the same file. Paths: SDK = `citadel-protocol/`, AGENT =
`citadel-internal-service/`, UI = `citadel-workspaces/`.

| WP | Owns |
|---|---|
| WP-A | UI `src/lib/cutover/` (new), the service worker update path (`src/main.tsx:172-187` and the worker it registers); AGENT `updater/`, `kernel/reconnect/report.rs`, `kernel/reconnect/policy.rs` on the 0.12 line; the 0.12 server's resume-record deletion on `Disconnect`/`Deregister` and its delivery of the 0.13 server key. |
| WP0 | The five oversize files, and nothing else: `citadel_proto/src/proto/session_manager.rs` (2883 lines), `session.rs` (3072), `peer/peer_layer.rs` (1372), `citadel_crypt/src/ratchets/ratchet_manager.rs` (2667), `citadel_user/src/client_account.rs` (786). Each original is renamed `.bak` per the repository rule. |
| WP1 | SDK the new `edge_ids` module in `citadel_types/src/proto/`, `citadel_proto/src/constants.rs`, `constants_since.rs`, `proto/version_gate.rs`, `proto/packet.rs` (header), `proto/session_map.rs`, `citadel_io` error codes; `citadel-internal-service-types` greeting field. |
| WP2 | SDK `citadel_user/` (all, after WP0's split); `proto/validation.rs`, `proto/packet_processor/preconnect_packet.rs`, `connect_packet.rs`, `register_packet.rs`; the admission half of the split `session_manager`; `proto/session_resume*.rs`; new `proto/handshake/`, `proto/directory/`, `proto/mail_keys/`. |
| WP3 | SDK `citadel_crypt/` (all), `citadel_wire/`, `citadel_pqcrypto/`; `proto/outbound_primary.rs`, `outbound_budget.rs`, `group_lane.rs`, `send_credit.rs`, `misc/primary_frame.rs`; new `proto/streams/`, `proto/scheduler/`, `proto/path_model/`; `proto/link/swap.rs`, `link/reattach/`, `link/cutover.rs`, `link/merge.rs`; `deploy/wt-edge/`. |
| WP4 | SDK `proto/peer/` except `mailbox.rs` and `mail_delivered.rs`; `proto/state_container/`; `proto/packet_processor/peer/`; `proto/link/p2p/`; group broadcast and new `proto/seats/`. |
| WP4 (cont.) | SDK `citadel_treekem/`. `proto/link/reattach/v3/p2p/` belongs to WP3 with the rest of `link/reattach/`. |
| WP5 | SDK `proto/account_log/` (new), `proto/peer/mailbox.rs`, `mail_delivered.rs`; `citadel-workspace-server-kernel/`; `citadel-workspace-types/`; `deploy/tenant-worker/`; server-side `citadel-multipath` mailbox. |
| WP6 | AGENT (all crates, including the wasm agent and the client half of `citadel-multipath`), except what WP-A owns on the 0.12 line. |
| WP7 | UI (all), `citadel-workspace-client-ts/`, except `src/lib/cutover/` until WP-A has shipped. |
| WP8 | `integration-tests/`, `.github/workflows/`, `scripts/` (including the rewritten `check-*.mjs` gates), `CLAUDE.md`, `docs/`. |

SDK crates not named above (`citadel_sdk`, `citadel_link`, `citadel_negotiation`, `citadel_media`,
`citadel_kv`, `citadel_io` beyond error codes, `citadel-protocol-types-ts`) are not expected to
change except for new test files, which each workstream adds under its own file names. Any other
edit there goes through the integrator.

**Shared files have one owner: the integrator.** `Cargo.toml` and lock files in every
workspace, `mod.rs`/`lib.rs` module lists, generated TypeScript bindings and the committed WASM
packages are changed only on `release/0.13` by the integrator lane, from requests the
workstreams put in their PR descriptions. The split halves of WP0's files are assigned to WP2,
WP3 or WP4 in WP0's PR description, file by file, before any of them starts.

**Cross-workstream interfaces are frozen in WP1.** WP1 lands the types and the trait
signatures the others build against (`EdgeTarget`, `SessionKey`, stream open/credit, the
account-log client trait, the directory fold). A change to one after WP1 merges is a request to
the integrator, not an edit.

## What each PR proves

| WP | Proof required to merge into `release/0.13` |
|---|---|
| Pre | The artefact list of [upgrade-jobs.md](upgrade-jobs.md) exists, with digests. |
| WP-A | The Phase A gates of [test-plan.md](test-plan.md) (Cutover): snapshot survives a give-up; sign-out writes a tombstone; never-enrolled accounts are enrolled; the service worker does not navigate a busy client; the bridge agent parks on 550 and does not update beside a 0.12 server. |
| WP0 | Byte-for-byte: concatenating each split equals the original modulo `mod`/`use` lines; the SDK's existing suite is green; no behaviour change. |
| WP1 | Recorded 0.12 frames get the legacy HALT; a 0.12 node and a 0.13 node refuse each other with 550 by name; the header round-trips; the structure script exists and is red on today's CID-keyed maps (it goes green as WP2–WP5 land). |
| WP2 | Crypto and handshake; Credentials and theft; Directory; Mail keys. |
| WP3 | Streams and flow control, including the RTT matrix and the wt-edge throttle gate. |
| WP4 | Edges and moves (with the model check); Groups (with the model check); the S4 regression. |
| WP5 | Stores and log (server side); Workspace; Job 2 of the upgrade jobs; the restore job. |
| WP6 | Stores and log (client side); Data sync; the agent half of Windows and documents; parked accounts. |
| WP7 | Windows and documents; the UI gate; every screen of §12.5; the deletions with their gates rewritten. |
| WP8 | Job 1 across the agent matrix; the canary probe; a two-tenant deployment with one flipped. |

Every proof includes its negative controls, seen red.

## Review gates

A Fable reviewer checks each workstream **before** its PR merges into `release/0.13`. The
review is adversarial: its job is to find a hole, not to approve.

For every workstream the reviewer:

1. Reads the diff against the design sections it implements and lists every deviation.
2. Runs the checklist at the end of [security.md](security.md).
3. Confirms each invariant the workstream touches has a gate, and that the gate's negative
   control was applied, seen to fail, and reverted.
4. Confirms no production default was added (every operator value is required configuration),
   no test-only code sits in a production path, and no file exceeds 250 lines.
5. Writes findings as holes in the format of [hole-hunt-log.md](hole-hunt-log.md). A critical
   or high hole blocks the merge. Each closed hole is appended to the log.

Additional gates:

| Gate | When | Blocks |
|---|---|---|
| G0 Interface freeze | WP1 merges | WP2–WP7 starting on real types. |
| G1 Crypto review | WP2 and WP3 PRs | Their merge. A second, independent Fable pass on the handshake, nonce derivation and the attach chain. |
| G2 Model checks green | WP4 PR | Its merge. |
| G3 Migration dry run | WP5 PR | Its merge. The pass runs against a copy of a production-scale tenant. |
| G4 Whole-design hole hunt | All workstreams merged into `release/0.13` | Marking the mega PR ready. A fresh Fable round over the integrated code, as rounds H, R and V were over the design. |
| G5 Parent `preflight.mjs` | Before ready | The same. |
| G6 Phase A exit | Production telemetry | Phase B. |
| G7 Cohort exit | Canary probe and migration counts | The next cohort. |

## Order of deletion

Deletions are part of the workstream that replaces the mechanism, in the same PR, with the
check scripts that name the deleted files. Nothing is left "to remove later": a kept legacy
path is listed in [removals.md](removals.md) under "Kept for one release", with the release
that removes it.

## Risks to the schedule

| Risk | Mitigation |
|---|---|
| The batch is a protocol generation, an agent rewrite and a page rewrite at once. "ASAP" and "one batch" pull against each other. | WP-A ships early and starts the Phase A clock while the rest is built. The owner can choose to split ([open-questions.md](open-questions.md), Q1). |
| WP0's splits conflict with any concurrent SDK work on master. | Land WP0 first and fast; freeze those five files on master until it merges. |
| The 17 "verify in code" items change a workstream's scope once read. | Each has a default; the owning workstream reads its items in its first day and reports before writing code. |
| Master moves under a long-lived integration branch. | Weekly merge of master into `release/0.13` by the integrator; protocol-affecting merges to master are frozen from capture to first flip. |
| DO isolate limits make pools, arena or two server builds not fit. | Measured in Pre; defaults exist (second Worker script). |
| Committed WASM packages go stale between workstreams. | Only the integrator rebuilds them; the artefact gate greps the shipped `.wasm`. |
