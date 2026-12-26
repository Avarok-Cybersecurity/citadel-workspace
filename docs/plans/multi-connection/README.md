# Citadel Protocol 0.13: edge sessions, streams and the account log

Design revision 4, written 2026-12-22. This folder is the complete design and the
implementation plan for the next release: multiple connections per account, multiplexed
streams inside each connection, one ratchet per edge, and an append-only account log read by
cursor. It is one batched release with a hard protocol cutover (0.12 to 0.13).

**Status: design only.** Nothing here was built or run. Line numbers come from code maps of
`eaf43428c` and reads of `f69c58c09`; master was at `92d22b305` (17 commits later) when these
files were written, and the references were not re-checked against it. The version constants
were re-read on `92d22b305`: `MINOR_VERSION = 12`, `PATCH_VERSION = 17`
(`citadel-protocol/citadel_proto/src/constants.rs:50,87`) and
`OLDEST_PEER_PROTOCOL_VERSION = (0, 12, 10)` (`proto/version_gate.rs:17`).

Paths are relative to the repository root. SDK paths are under
`citadel-protocol/citadel_proto/src/proto/` and agent paths under
`citadel-internal-service/citadel-internal-service/src/kernel/` unless a crate is named.

## Files

| File | Contents |
|---|---|
| [identities-and-invariants.md](identities-and-invariants.md) | Types (§1) and invariants I1–I25 (§2). |
| [connection-and-streams.md](connection-and-streams.md) | Wire format, edge lifetime, streams, flow control, scheduler, path model. |
| [handshake.md](handshake.md) | C2S handshake state machine, SYN admission order, STAGE0, bootstrap admission. |
| [ratchets-per-edge.md](ratchets-per-edge.md) | Nonces, rekey, truncation, bundles, credentials, `auth_epoch`. |
| [account-directory.md](account-directory.md) | The signed directory chain, enrolment, never-enrolled accounts. |
| [pair-edges-and-ownership.md](pair-edges-and-ownership.md) | Pair (P2P) edges, moves, group seats, calls. |
| [stores-and-windows.md](stores-and-windows.md) | Stores, replicas, the attach chain, node hosts and windows. |
| [server-log-and-cursors.md](server-log-and-cursors.md) | The account log, mail keys, chat delivery. |
| [server.md](server.md) | Sessions, workspace kernel, limits, memory, carriers, storage incarnation. |
| [data-sync.md](data-sync.md) | CRDT vs OT vs LWW: decision per data class. |
| [removals.md](removals.md) | Every removed mechanism, where it lives, what replaces it. |
| [versioning-and-cutover.md](versioning-and-cutover.md) | Constants, migration passes, three-phase rollout, refusal wording, rollback. |
| [security.md](security.md) | Properties, forward secrecy, metadata, residual limits. |
| [failure-and-recovery.md](failure-and-recovery.md) | Failure table. |
| [test-plan.md](test-plan.md) | Gates with negative controls, model checks and property tests. |
| [upgrade-jobs.md](upgrade-jobs.md) | The two CI upgrade jobs, the canary probe, what to capture first. |
| [implementation-plan.md](implementation-plan.md) | Workstreams, file ownership, order, review gates. |
| [hole-hunt-log.md](hole-hunt-log.md) | Every hole found across three review rounds and its closure. |
| [open-questions.md](open-questions.md) | What needs the owner, and what must be verified in code first. |

## The model in one page

- **Identity** is written once at register and read-only afterwards. A device bundle is
  write-once per epoch and used only through `export_secret`.
- **A ratchet belongs to one edge.** Every connection runs a fresh KEM during its own
  handshake and owns the resulting chain. Nothing is shared, so nothing can fork.
- **Streams** are independent lanes inside an edge, each with its own credit, so a file
  transfer never blocks a call or a chat.
- **Mutable account data** has one sequencer (the server, for data it can read) or is a merge
  structure (for end-to-end data). See [data-sync.md](data-sync.md).
- **Inbound messages** come from an append-only account log. Each durable store reads it with
  its own cursor.

### Graph framing

| Rule | Meaning here |
|---|---|
| Address edges, never vertices | Every packet names `(edge, stream)`. No session, route or virtual connection is selected by CID alone (I1). This is the S4 fix: relay routes are keyed by `PairEdgeId`. |
| Ownership is a forest, re-rooted atomically | A carrier swap, a pair-edge re-root and a group-seat hand-off all install and verify the new attachment before the old one is released, and commit on a dedicated confirm (I11, I18). |
| Ratchet chains stay linear | Version n+1 is produced only by that edge's manager from n (I2, I4). |
| Shared state is immutable or a merge structure | Bundles are write-once; the directory is one signed chain with one sequencer; client data is LWW, max-register or CRDT (I5, I20). |

## Corrections to the goal text

- **C1.** The server already holds one ratchet per session, keyed (cid, device). The fork risk
  is on the client, and between two nodes of one device. 0.13 widens the key by one dimension.
- **C2.** GitHub #525 is a media path-gate flake, not evidence of a ratchet fork. The fork
  mechanism is real in the code.
- **C3.** No 35 s constant exists. The nearest source is the 30 s writer-lease TTL plus the 5 s
  dead-leader timeout; both are deleted.
- **C4.** The server reads workspace data (tree, node chat, Documents). It cannot read
  pair-edge traffic, sealed envelopes or RE-VFS bytes. So "OT is impossible because the server
  is blind" is wrong as a premise; OT is still rejected ([data-sync.md](data-sync.md)).

## Decisions

Each of these can be overruled by the owner; see [open-questions.md](open-questions.md).

| # | Decision |
|---|---|
| D1 | An edge belongs to a **node**, not a tab. A node is one SDK process (installed agent, in-page agent, phone). A tab is a window with a `WindowId`. |
| D2 | In-page hosting: a SharedWorker named by build id where it exists; elsewhere single-window behind the store lock with "Use this tab instead". |
| D3 | Chat is log-first, for durable frames only. Every durable frame is appended to the recipient's account log once per recipient device; a pair edge carries the byte-identical frame as a fast path. The server sees timing and size of durable frames, and log bodies are protected by mail keys, not the pair ratchet. |
| D4 | One batch, three phases. Phase A is an ordinary release on the 0.12 protocol (a page and a bridge agent). Phase B flips tenants in cohorts. Phase C promotes the 0.13 agent. |
| D5 | Migration is additive for data, never for security state. Rollback is per tenant, until that tenant's first 0.13 admission. |
| D6 | Limits are protocol ceilings; every operator value is required configuration with no default. |
| D7 | `DeviceKey` is not a sign-in factor. After a password change, recovery, revocation or "sign out everywhere", every device needs its password or passkey once. The one exception is the one-shot `LegacyDeviceKey` at cutover. |
| D8 | A device is certified by the account root, always. A password-only sign-in on a new computer is `Uncertified` until approved. |
| D9 | The workspace tree moves to one row per node in this batch. |
| D10 | Cohort flipping is required. Both protocol generations run side by side in production, selected per tenant. |
| D11 | A bundle-less bootstrap admission exists. It spends one KEM before any bundle authentication, from its own small budget behind a mandatory cookie. This is the one deliberate exception to I6. |
| D12 | Every durable frame carries an ML-DSA-65 signature inside the seal: about 3.3 kB per sealed copy. Log shares are sized from measurement. |
| D13 | Enrolment during the upgrade trusts the 0.12 server once. A second store of a never-enrolled account is enrolled automatically and marked "added during the upgrade" in the device list. |
| D14 | An account whose devices are all offline can still be sealed to after its freshness statement expires. Without this, offline delivery fails. |
| D15 | The bridge agent is a second agent update for desktop users (one ordinary update before the cutover, one at it). The alternative leaves installed-agent users locked out during the flip and self-hosted users in an update loop. |

## Data-sync verdict

The rule that replaces "CRDT vs OT vs LWW" is: **choose by who can order the writes.**

| Who orders | Classes | Model |
|---|---|---|
| A plaintext server | Tree, roles, node chat, app KV | Server-sequenced log or compare-and-set. |
| Nobody (end to end, offline, several replicas) | 1:1 conversations, reactions, settings, RE-VFS index, 1:1 documents | The cheapest merge structure that fits: max-register, LWW map, sequence CRDT. |
| No one needs to | Identity, sealed file bytes, sent message bodies | Immutable. |

OT is rejected: it would be a second rich-text engine beside `cdoc-crdt`, it cannot serve
offline replicas or serverless 1:1 documents, and its speed-up is small. Fractional indexing
is deferred because no reorder operation exists today.

## What was read for revision 4

| File | What it showed |
|---|---|
| `citadel_user/src/client_account.rs:641-651`, `account_signing_key_slot.rs:36-45` | `p2p_signing_key_or_draw` draws a key for a legacy record. Two stores of one never-enrolled account can hold different keys. |
| `updater/release.rs:10, 55-56`, `updater/github.rs:94` | The deployed updater requests only `LATEST_URL` and returns no candidate for a draft or prerelease. There is no exact-tag path. |
| `deploy/tenant-worker/worker.mjs:238-241` | `meter.admits(connections_max)` refuses the upgrade before the node sees a byte. |
| `citadel-workspaces/src/lib/device-pairing/device-key-sign-in.ts:5-6` | A device-key session is not kept and gets no stay-signed-in credential. |
| `citadel-multipath/src/wire.rs:57-62` | `SealedEnvelope` is `{ header, ct }`. Whether the plaintext carries a sender signature was not established. |
| `citadel-workspaces/src/main.tsx:172-187` | The existing service worker update uses `skipWaiting` and takes every client at once. |
| Not checked | Whether any IndexedDB transaction uses strict durability. The design assumes none does. |

Everything else comes from the code maps, earlier revisions' reads, or reviewers' statements.

## Review history

Three hole-hunt rounds: revision 2 (H1–H68), revision 3 (R1–R57), revision 4 (V1–V51). All
176 are listed with their closures in [hole-hunt-log.md](hole-hunt-log.md). None is left open
without a default; the residual limits that cannot be closed by design are stated in
[security.md](security.md) and the choices that need the owner are in
[open-questions.md](open-questions.md).
