# Test plan

Part of the [0.13 design](README.md). Covers the gates of §15. The upgrade jobs (§12.7) are in [upgrade-jobs.md](upgrade-jobs.md).

## Rules

- **Every gate has a negative control that must fail when the fix is removed.** A gate that has never been seen red proves nothing. The control is named after "Control:" where it is not simply "remove the mechanism".
- A control is applied, seen to fail, reverted, and the revert is verified (file content and a rebuilt binary; restoring a file must bump its mtime). Check exit status directly, never through a pipe.
- Timing-sensitive gates run on GitHub-hosted runners, never on the shared Mac.
- Integration gates share one backend: no concurrent runs.
- **Model checks and property tests** are marked **[M]** and **[P]**. Model checks are exhaustive over the named interleavings (a small explicit-state checker in Rust tests, or `loom`/`stateright` where it fits); property tests use `proptest` with boxed strategies.
- Nothing in this file has been run. Bounds written as N are set when the first measurement exists.

## Invariant coverage

| Invariant | Gates |
|---|---|
| I1, I7 | Edges and moves; Structure |
| I2, I4, I8, I9 | Crypto and handshake |
| I3, I11 | Edges and moves [M] |
| I5, I6 | Crypto and handshake |
| I10, I15, I19 | Streams and flow control |
| I12, I13, I21, I23, I24 | Stores and log |
| I14 | Credentials and theft; Stores and log |
| I16, I22 | Cutover; [upgrade-jobs.md](upgrade-jobs.md) |
| I17 | Mail keys |
| I18 | Groups [M] |
| I20 | Directory |
| I25 | Windows and documents |

## Crypto and handshake

- Two edges of one device stay up through 100 interleaved rekeys each. Control: both edges share one `PeerSessionCrypto`.
- **[P]** The rekey state machine with both ends triggering at every step never commits divergent versions.
- A replayed SYN takes no second reservation; no client re-uses a `client_nonce`.
- Junk SYNs at ten times `handshake_rate`, and one recorded SYN replayed continuously: a valid login completes within one retry.
- Junk SYNs for one CID at 100 times the bucket from 10 sources: the victim signs in within two retries. Control: a per-CID bucket that drops.
- 500 clients behind one address all re-admit within the jitter window.
- After a reboot, a cookie obtained for a recorded SYN does not let it open. Control: cookie outside the associated data.
- A man in the middle holding the bundle fails STAGE0. A party holding the bundle cannot answer `CHALLENGE`, and learns no close capability or `ReplicaId` from `HELLO`.
- Step up replica A, wait past the overlap, replica B signs in with only the password and keeps its `ReplicaId` and outbox. Control: no bootstrap.
- Two replicas step up concurrently: one bundle epoch, both in. Control: rotate on every step-up.
- **[P]** No two `(direction, stream, packet id)` triples share a nonce input.
- `export_secret` agrees between client and server for a legacy, an enrolled and a recovered account.
- A self-hosted server rotates its key under its own root and clients follow.

## Credentials and theft

- Copy a store, change the password: the copy opens no edge and decrypts nothing appended afterwards.
- The same with a test server that accepts a `MailKey` signed by the copied device key: senders reject it. Control: no `DeviceRekeyed`.
- The thief attaches and withholds the confirm; the owner attaches: the alarm fires and the thief had no App access. Control: an unrestricted pre-confirm edge.
- kill -9 and discard the IndexedDB tail after a confirm: the store is `ReplicaRolledBack` with no account-wide notice. Control: one-generation-back treated as theft.
- The lineage secret presented after a rollback raises the alarm.
- The agent consumes a `LegacyResume`, then the in-page node presents the same one: no alarm, both in.
- A leaked old bundle cannot obtain the rotated one.

## Directory

- Two nodes of one device race a register against a retire: both entries land, in order.
- A test server withholds a revocation and serves the revoked device's own entries. An honest device's frame carries the real head, and the peer stops sealing to the revoked device. Control: frames carry only `DirSeq`.
- The revoked device's own `FreshHead` does not keep it fresh.
- A test server serves a device-signed checkpoint with an extra device: a fresh peer refuses it.
- Recover an account whose primary is gone: a peer sees "key changed" once and messaging resumes. Control: a second `Genesis` treated as equivocation.
- A device publishing `MailKey` as fast as allowed: a concurrent sender's message is accepted on the first or second try, and peer CPU stays bounded.
- Enrol or revoke a device between seal and append: `RosterStale`, then delivery.
- A frame from a replica the receiver has not learned is parked, then applied.
- **[P]** Authority resolution is deterministic: any two peers shown the same set of entries, in any order, fold to the same state or both raise `DirectoryEquivocation`.

## Mail keys

- A replica crashes right after publishing an epoch: its sibling can open entries sealed to it. Control: wraps as side records.
- A replica registers while every key holder is offline: it rotates, parks what it cannot open, and is made whole when a sibling returns.
- Every holder of an epoch is wiped: senders get `Expired` and the re-sealed messages arrive.
- A recipient's only device is offline for twice `mail_key_rotation`: the message is accepted and read on return. Control: `not_after` as a sealing bound.
- One of two devices is offline for twice the rotation period: the other still receives, and the first converges on return.

## Streams and flow control

- Drop the carrier with in-flight packets under version n, rekey twice, hold 60 s, reattach: every journal packet decrypts.
- A carrier double that reorders across streams: OPEN, rekey, truncate and FIN survive.
- Drop each control frame type exactly at the swap (rekey step, `RESET`, `RESET_ACK`, `TRUNCATE_PROPOSE`, re-root confirm): the edge recovers. Control: no control journal.
- Replay a closed stream's packets: zero deliveries.
- Saturating Bulk in both directions over a throttled WebSocket for 60 s: throughput never reaches zero.
- Time bounds: Chat queueing under 250 ms at 250 kbit/s with saturating Bulk. Bulk at least 80% of link rate at 100 ms, 600 ms and 1.5 s RTT. An edge idle for 10 minutes reaches 80% within N round trips. Control for each: rate × delay sizing.
- A call alone on an idle WebSocket for 60 s loses under 1% of media to the policer. A call plus saturating Bulk keeps media queueing under 50 ms. Control: policing against measured rate.
- The Chat bound through a real wt-edge. Throttle the DO leg to 10% for 10 s under a saturating upload: the session survives and edge memory stays under its budget. Control: overflow ends the session.
- One window stalls an iHTTP download and another saturates uploads: a third window's document edit round trip stays under the Chat bound. Control: one ordered App stream.
- A client that requests in a loop and never reads, and one that never acknowledges: server memory stays flat.
- A week of backlog in one group does not delay a live message in another.
- An OPEN/RESET loop closes the edge with `StreamChurn`.
- 32 edges rekeying as fast as allowed: another account's Chat round trip stays under the bound.
- **[P]** Credit accounting: for any interleaving of sends, credits and acks, a sender never exceeds `min(limit, acked + window)` and no stream's progress depends on another stream's consumer.

## Edges and moves

- A replayed reattach proof does not move the edge. Nor does it together with a held-back keep-alive, on an attacker's carrier. Control: commit on any fresh packet.
- **[M]** Reattach and re-root: client-first, server-first, both-at-once, lost message at each step, double drop, after a DO eviction, and a server that replays any earlier message. Safety: both ends agree on (epoch, endpoint) whenever both are Stable. Liveness: with a fair network, a proposal eventually commits.
- Re-root so the endpoint order inverts, then 100 interleaved rekeys. Control: role recomputed from endpoint order.
- Kill and restart a node: a peer message reaches the new edge without waiting for the grace.
- The S4 regression: two devices of B hold routes from A; tearing one down leaves the other. Control: routes keyed by peer CID.
- A two-node account with 20 pair edges per node recovers all 40 after an eviction, with no KEM.
- At the cap with eight dead Open edges, the device still gets in.
- Tenant at cap with idle pre-auth sockets from one address: an owner step-up still gets in. Tenant at cap, drop and swap a carrier: the edge reattaches without a new handshake.
- A `PeerConnect` loop is throttled by the server, and by the receiver.

## Stores and log

- An old SharedWorker and a new build: one store writer at every instant.
- A cloned store that worked offline converges after detection.
- kill -9 and discard the IndexedDB tail between send and commit: the next message arrives. Control: no id reservation.
- A test server appends a self-sealed frame claiming a real source and its next id: it is rejected and the real frame is applied. Control: dedupe before verification.
- Fail the own-copy append: the sibling device converges. Control: one settle bit.
- Retry a peer batch after a lost response: one entry.
- Append during catch-up: entries arrive in order with no gap.
- A wiped browser stops pinning retention and is retired.
- Crash between the cursor move and the sync: the debt is resumed.
- A recipient offline past `log_retention`: the sender is told.
- Rows and bytes per message with three devices on each side, including signatures; log shares are sized from the result.
- A phone in a pocket is not woken by receipts. One origin sending at ten times `wake_rate`: a second origin's message still wakes the device within the bound.
- Two redial storms, then a third wave of new edges is admitted. Control: admission by `byteLength`.
- The restore job of [server.md](server.md) §9.4.
- **[P]** For any sequence of appends, acks, gaps and crashes, a replica's applied set equals the audience's entries up to its cursor, minus ranges covered by an open `SyncDebt`, `ParkedEntry` or `KeyDebt` (I12, I13).

## Windows and documents

- Two windows on one node edit one document and converge.
- CDP-freeze the original, duplicate it, edit in both, thaw: no `ClockReuse`, and convergence. Control: the 500 ms ping.
- Kill a tab between sending an op and persisting its clock: no `ClockReuse`. Control: no clock reservation.
- A 1:1 document edited on one laptop reaches the same account's phone with the peer offline, and the peer's phone with the peer's laptop retired.
- Freeze the RTC-hosting tab mid-transfer: the transfer continues on relay.
- Close a window holding a call: the peer gets `CallEnded`.
- Reminders, idle install and auto-connect polling fire once per browser with three tabs open. Control: no Web Lock.

## Groups

- Close the seat holder's edge, restart it, evict the DO: the seat has not moved.
- **[M]** Seat transfer: a crash of each party and a foreign commit at each step. The member can always decrypt. Control: commit before the fenced swap.
- After a hand-off, the old holder cannot decrypt group traffic.
- Two replicas claim one seat epoch: every processor accepts exactly one.
- An unassigned seat with the owner offline: a commit issued before the claim is processed after it.

## Data sync

- **[P]** Every merge is commutative, associative and idempotent, including retraction sets and equal stamps.
- Two independent replicas converge, per class in [data-sync.md](data-sync.md).
- A device with its clock in 2030 retracts; a later edit from another device wins.
- A stale connection fails to regress a node-channel read cursor. Control: unconditional insert.
- A lagging second reader loses nothing after the first reader acks.
- Two admins edit one role from stale views: the second gets a conflict.

## Workspace

- Import several hundred nodes with many subscribers: each edge fetches at most one delta per interval, and server memory stays flat.
- Two edges of one account act within the same second: neither is refused by the other's rate gate, and the account cap still holds.

## Cutover

- Recorded bytes from each pinned agent release: the HALT; a SYN, a v3 resume frame and a v1 reattach frame each answered with a legacy HALT that the client surfaces as 550.
- Both upgrade jobs, across the agent matrix ([upgrade-jobs.md](upgrade-jobs.md)).
- A seeded production-scale tenant flipped and used while a second tenant stays on 0.12 in the same deployment.
- The Phase A service worker does not navigate a client in a call.
- A parked account's conversations and outbox survive until its server upgrades.
- A bridge agent beside a 0.12 self-hosted server does not update to 0.13.
- A real installed iOS and Android PWA takes the Phase A build.
- One injected 0.12 frame on a plain carrier does not produce the terminal screen.
- The shipped `.wasm` contains the 0.13 constant and a new field name.
- A 0.12 node dialling a 0.13 node, and the reverse, each surface code 550 by name.

## Structure

- A script fails on any `HashMap<u64,` keyed session, route or vconn map under `proto/` outside an allow-list.
- The existing gates stay green after their rewrite: session removals, folded workflows, file length, bundle budget.
- No file added or split by this release exceeds 250 lines.

## UI

Every screen and banner in [versioning-and-cutover.md](versioning-and-cutover.md) §12.5 goes through the UX review gate before merge and after deploy, in Chromium and WebKit, at 390 px and desktop widths. Assertions on visibility are geometric, not `toBeVisible`.
