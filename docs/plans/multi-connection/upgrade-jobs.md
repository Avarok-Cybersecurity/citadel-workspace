# Upgrade jobs in CI

Part of the [0.13 design](README.md). Covers §12.7. These two jobs are the proof that the
cutover of [versioning-and-cutover.md](versioning-and-cutover.md) loses nothing. They run
against the artefacts that are actually deployed, not a rebuilt 0.12.

## Job 1: docker

Self-hosted runner, not sharing the integration backend. A matrix over the pinned agent
releases: the current release, the bridge release, and the oldest release still seen in
telemetry or still able to connect.

1. Pull the pinned artefacts by tag and digest.
2. Seed:
   - accounts; P2P registrations; unacked ILM rows; offline mail; browser kept sessions;
   - an installed agent plus its browser standby, fresh and stale-for-weeks;
   - an expired writer lease, and a lease naming a removed agent;
   - **a never-enrolled single-device account**;
   - a never-enrolled account on two browser profiles **with two different legacy signing keys**;
   - **a device added by pairing that never had a password typed on it**;
   - a group whose non-holding device signs in first, and **a group whose owner is offline at
     the flip with a commit issued before any claim**;
   - read cursors naming deleted messages;
   - a fast-clock `edited_at`;
   - documents, including a 1:1 document edited on one device only.
3. Leave the 0.12 page and agent live. Run Phase A. **Sign one account out during Phase A.**
   Flip the tenant without clearing volumes or the browser profile, **leaving a second tenant
   on 0.12 in the same deployment**.
4. Assert, each with a negative control:

| # | Assertion |
|---|---|
| 1 | Every snapshotted account signs in with no password, including the never-enrolled and the paired device. |
| 2 | The account signed out during Phase A is not signed back in, and a give-up did not erase a snapshot. |
| 3 | The agent consumes a grant and the in-page node then presents the same one: both get in, with no alarm. |
| 4 | Every pre-cutover message is present exactly once on both stores of one computer, including with a stale-for-weeks standby and a recipient that has swept. |
| 5 | Migrated mail addressed to `FIRST_DEVICE` is read by device 1. |
| 6 | A peer that pinned either legacy key accepts the account with no prompt; a peer that pinned neither sees one key-change prompt. |
| 7 | Pending offline mail arrives when the sender never upgrades. |
| 8 | No unsent outbox row is lost. |
| 9 | Read cursors did not move backwards; documents open and accept edits. |
| 10 | Two stores migrated independently converge with a third that received a post-migration edit. |
| 11 | A 0.12 tab left open loses no data and never reaches the reset screen. |
| 12 | The group's leaf holder keeps the seat, and the commit issued before any claim is processed after it. |
| 13 | With an installed pre-bridge agent attached, the user keeps working in the page across the flip, and the agent updates at promotion. |
| 14 | A bridge agent updates as soon as its server flips. |
| 15 | A 0.12 page meeting a 0.13 agent shows the existing notice. |
| 16 | The second tenant still works on 0.12. |

5. **Rollback contract.** Flip a tenant, do not admit, flip back: it works on 0.12 with nothing
   lost. Flip, admit once, attempt to flip back: refused by the `point_of_no_return` marker.
   Under 0.13 revoke a device and change a password, then inspect storage: the 0.12 bundle,
   resume records and auth record named in the rollback table are gone.

## Job 2: the Durable Object

wrangler or miniflare.

- Seed 0.12 DO storage at production scale.
- Assert the pass completes inside the platform limits, with a crash injected at every step
  (M1–M11) and at a chunk boundary inside each.
- Assert the dry-run counts equal the real pass's counts.
- **Start the DO with a wrong wrap secret:** nothing is overwritten and the failure is named.
- **Restore to a pre-activity snapshot** and assert: no equivocation alarm; no
  `SecurityNotice`; every account back in with one password entry.
- Rotate the wrap key with two ids live, crash the re-wrap pass midway, resume: zero records
  remain under the old id before it is retired.

## Artefact gate

A script greps the shipped `.wasm` files for the 0.13 version constant and a new field name. A
stale WASM build silently drops new request fields, because serde ignores unknown ones.

## Canary probe (used by Phase B and Phase C)

The probe completes a real 0.13 handshake on a canary tenant for four cases:

1. a legacy never-enrolled account;
2. an enrolled multi-device account;
3. a device added by pairing;
4. a recovered account.

Then, for each: send a message to a second account and read it on a second device; open a
document and see an edit from the other device; place and end a call. A probe that only
handshakes proves the gate, not the product.

## What must be captured before any 0.13 code merges

| Artefact | Why |
|---|---|
| Agent release assets by tag and digest (current, oldest reachable) | The matrix; recorded frames. |
| Deployed Worker version id and page bundle hash | The 0.12 side of Job 1 must be what users run. |
| Recorded first frames from each pinned agent: SYN, v3 resume, v1 reattach, the 550 HALT | The legacy-HALT gates. |
| Recorded agent-socket frames: greeting, update-status, install | The 0.12 agent-socket shim in the 0.13 page. |
| Edges per seat, measured on production | `connections_per_seat` for 0.13. |
| Count of accounts with more than one legacy signing key (from Phase A reports) | The size of the key-change-prompt case. |

Master must not take protocol-affecting merges between this capture and the first flip, or the
capture is repeated.

## Negative controls for the jobs themselves

- Break the snapshot write in the Phase A page: assertion 1 must fail.
- Remove the tombstone check in the 0.13 page: assertion 2 must fail.
- Treat a second `LegacyResume` presentation as theft: assertion 3 must fail.
- Drop the `stale_origin` wait: assertion 4 must fail for the stale standby.
- Remove the `FIRST_DEVICE` alias: assertion 5 must fail.
- Omit `LegacyKeyLink`: assertion 6 must show a prompt where none is expected.
- Convert stamps without the migration-time clamp: assertion 10 must fail for the fast-clock
  seed.
- Route unassigned-seat key material nowhere: assertion 12 must fail.

A job run in which any control did not fail is invalid, whatever its colour.
