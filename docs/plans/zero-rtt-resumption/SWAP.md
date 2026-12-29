# The swap (item 6)

## What the swap must guarantee

- The two ends never hold different ratchets. There is no ratchet reset.
- No frame is lost and no frame arrives twice. Frames arrive in the order they were sent.
- Neither direction stalls while the old path still works.
- The old path closes cleanly (FIN), without a reset.

All four are properties of the frame stream that the C2S journal already counts. The journal
counts frames per session, across every stream the session runs on: frame `n` is the session's
`n`-th frame in each direction. No sequence number crosses the wire.

## 1. Where the swap happens in code

`link/swap.rs::run_links` runs a session over one stream at a time:

- `run_one` gives each stream its own writer task, `WriterTask`.
- The `OutboundPrimaryStreamReceiver` survives from stream to stream.
- The reader is `execute_inbound_stream`.
- A server-side reattach arrives on `SessionLink::incoming` and ends the run as
  `Ended::Displaced(stream)`.

v3 keeps that loop. It adds one state between two streams, **`Cutover { old, new }`**. In this
state the old stream's reader and writer stay up while the new stream is opened, admitted and
confirmed.

There is no lock on the hot path. The writer task's queue is handed from old to new exactly as
`writer.stop()` already hands it to the next stream. The handover happens at a frame boundary,
after the old writer has written the `CUTOVER` marker.

## 2. Migrate: make-before-break

```
C                                   old path                    new path                         S
|-- (all traffic) ----------------->|                           |                                |
|-- Resume{mode:Migrate} -------------------------------------->| admit: tentative,              |
|                                   |                           | old stays primary              |
|<------------------------------------------------- Resumed{confirm_nonce, next_challenge} -----|
|-- CUTOVER{sent=Sc} (last on old)->|                           |                                |
|-- RESUME_CONFIRM, then C's data ----------------------------->| commit: challenge consumed     |
|<- S's data up to CUTOVER{sent=Ss} |                           |                                |
|<------------------------------------------------- S's data after Ss --------------------------|
|   both ends FIN the old path after their CUTOVER and read it to EOF (DRAIN_DEADLINE, 500 ms)  |
```

1. **C sends no data on the new path until `Resumed` arrives.** Meanwhile the old path carries
   everything, so the round trip costs no interruption. If C were to cut over first and then be
   refused, it would have to undo a half-closed old path.
2. **C cuts over at a frame boundary.**
   - C's writer writes a sealed `CUTOVER { sent: Sc }` as the last frame on the old path.
   - C's writer then moves to the new path. The first frame it writes there is
     `RESUME_CONFIRM { H(confirm_nonce), first_seq: Sc+1 }`.
3. **S reads both paths.**
   - S reads the old path until it has counted `CUTOVER`. The old path is ordered, so at that
     point every frame up to `Sc` has arrived.
   - Meanwhile, S buffers the new path's raw frames without validating them. The buffer is bounded
     by `JournalPolicy.max_bytes`.
   - S then switches its reader to the new path.
4. **S commits on `RESUME_CONFIRM`.**
   - S's writer writes `CUTOVER { sent: Ss }` on the old path and moves to the new one.
   - The challenge is consumed, and the next link of the challenge chain becomes current. Both
     ends derive it from the consumed link, the `r` sent sealed in `Resumed`, and the ratchet
     secret (CRYPTO.md §3). The hold entry records the commit's attempt, `path_nonce` and chain
     index (DESIGN.md §5).
5. **C reads both paths.** C reads the old path until it has counted S's `CUTOVER`, buffering the
   new path meanwhile, then switches over.
6. **Close.** Each end has written its `CUTOVER` as its last frame, so it FINs the old path and
   reads it to EOF within `DRAIN_DEADLINE`. This uses the existing graceful close in `run_one`'s
   stopper arm, not a reset.

**Atomicity.** Each direction switches exactly once, at a frame boundary named by a count. The
receiver never processes a new-path frame before the old path's last frame. The only shared state
is the journal ledger, which already serialises `record` and `count`.

**The old path dies mid-cutover.** This is rare: it needs the old path to die within about one RTT.

- The receiver's count on the old path stops at `k`, below `first_seq − 1`.
- The receiver drops its raw new-path buffer. Nothing in it was validated, so the anti-replay
  window never saw it.
- The receiver sends sealed `REWIND { after: k }` on the new path.
- The sender writes sealed `REWIND_MARK { after: k }`, then every journal frame after `k`, as
  first sealed.
- The receiver skips raw frames until the mark, by peeking at the obfuscated header's
  `cmd_primary`/`cmd_aux`, which needs no decryption. It validates the mark and then reads on in
  order.
- The cost is resending about one RTT of frames. If the journal no longer holds frame `k+1`,
  the result is `JournalOverflow`: the session ends and C signs in afresh, as today.

### Design change (approved 2026-12-18): the boundary travels first on the new path

The diagram above puts each sender's `CUTOVER { sent }` as its **last sealed frame on the old
path**. As built, the boundary instead goes **first on the new path**, and the steps change so:

- A sender stops its old writer at a frame boundary, takes its sent count `B` from the ledger,
  FINs the old path, and writes `CUTOVER { B }` as the first frame on the new path, ahead of its
  new data. The old path carries no marker.
- The receiver merges the two paths in a pure state machine (`link/cutover.rs`): old-path frames
  pass until its count reaches `B`; new-path frames are held meanwhile, at most
  `JournalPolicy.max_bytes`; then the held frames pass and the new path is read alone.
- **Why.** A sealed keep-alive on the old path is recognised only inside packet processing, after
  decryption, so the layer that merges raw frames below the session would have needed a signal
  back up from the packet processor to know when to switch: a cross-layer coupling, and a race.
  A boundary that arrives first on the new path is read where the merge happens.
- **`B` is authenticated.** A forged `B` would steer the merge: a small one drops or reorders
  old-path frames, a huge one stalls the session. So `B` travels only inside a unit sealed under
  the session's keys and bound to the resume (its attempt and `path_nonce`, and the direction); the
  frame around it is raw for framing only. The receiver hands `B` to the merger only once it
  opened; one that does not open is never used, and the deadline below recovers.
- **The wait is bounded.** If the old path's count does not reach `B` within the seal deadline, if
  the old path ends first, or if the held frames pass their bound, the receiver sends
  `REWIND { after: k }` and the sender answers `REWIND_MARK { k }` and its journal after `k`, as
  below. A `CUTOVER` that comes again, or after the switch, changes nothing.
- `REWIND` and `REWIND_MARK` are sealed the same way, so a forged mark cannot make the receiver
  skip frames.

### The freeze (approved 2026-12-18): no chain rotation while a Migrate is in flight

A Migrate's old path is alive, so a rekey can land in the middle of it, and every rekey rotates
the resume chain (DESIGN.md §3). Unfrozen, that raced the Migrate two ways, both seen in testing:

- **Theft by an honest client.** C reads link `n` and seals its resume over it. A rotation's
  `RESUME_CHALLENGE { n+1 }` then reaches C on the old path; C advances and acknowledges it, and S
  retires link `n`. The resume over `n` arrives naming a link two back, which S must read as theft:
  the session ends and the device's resume credential is revoked. A migrate right after login is
  enough, as the login's own rekey is still landing.
- **A lost commit.** A rekey landing between S admitting the Migrate and its confirmation rotated
  the chain, which drops the tentative resume. The confirmation then matched nothing, after C had
  already moved to the new path, and the session was lost.

The freeze, on both ends:

- **Client.** C sets its migrating flag before it reads the link its resume answers, and
  `RESUME_CHALLENGE` checks the flag under the same lock. While it is set, a link that arrives is
  kept, not applied and not acknowledged, so S keeps link `n` acceptable as the previous one. When
  the Migrate ends, however it ends, C clears the flag and applies the kept link if it still
  follows its own (a committed Migrate moved past it, and it is dropped).
- **Server.** Only a Migrate that passed admission (a valid proof over a link S holds) freezes;
  an unverified request freezes nothing, and a Redial never does. While the admitted Migrate is
  tentative, a rekey neither rotates the chain nor drops the Migrate; it is held. The freeze ends
  at the commit, at the abandonment, or at the seal deadline, whichever is first, and a held rekey
  then rotates the chain at once, under the latest ratchet.
- **Bounded by the rate.** Every Migrate is admitted through the session's resume rate limit
  (`ResumeRate`, 8 a minute in production), so repeated Migrates cannot keep the chain frozen for
  long.

**The cost.** The previous link stays acceptable for up to one seal deadline longer (30 s in
production), and one rotation is skipped; the Migrate's own commit moves the chain with fresh
randomness in its place. Theft detection is otherwise unchanged: the state is the one an
unacknowledged rotation already leaves, and a resume over a link two back is still theft. A
Migrate over an old link is *not* exempted from theft detection: a thief could then label its
resume a Migrate.

Tests: `admission_freeze_tests` (pure: held rekey, abandonment, the deadline, unverified requests,
Redials, the rate) and `migrate_freeze_e2e_tests` (both races and a failed Migrate, each run in
one order by a gate on the new path; each red with its half of the freeze removed).

### As built (M2)

- **Writer.** `WriterTask::cut` queues a `Cutover` packet on the control queue; the writer's queue
  receiver stops at it between frames, the writer flushes and its drop FINs the old path. `B` is
  `ledger.sent()` once the writer is joined. A writer that does not reach the marker within
  `DRAIN_DEADLINE` is stopped where it is, and the other end rewinds. Nothing is fenced: the
  writer restarts on the new path with what was still queued, on the same journal generation.
- **Reader.** Every stream's reader is a `MergedReader` (`link/merge.rs`, `merge_cut.rs`) feeding
  `cutover.rs`. A path that arrives before the previous Migrate switched waits for that switch.
  After the switch the old path is read to its end within `DRAIN_DEADLINE`, so it closes with a FIN.
- **REWIND.** A `Rewind` packet carries the sealed mark; the writer's queue receiver resolves the
  journal's frames after `k` when it takes the packet, so the resend is in the writer's order.
- **Server.** `v3/serve_migrate.rs` admits without fencing (`server_admits_migrate` checks only
  the rekey state), reads the confirmation within the seal deadline, commits, and hands the stream
  to the session, which cuts over (`link/swap_cut.rs`). An old path that ends while an admitted
  Migrate's path is on its way is not the session's end: the reader waits up to the seal deadline.
- **Client.** `NodeRequest::MigrateSession { session_cid, to: MigratePath }`, answered by
  `NodeResult::Migrate` (no SDK wrapper: the crate root is at its length cap; send the request on
  the `NodeRemote`). The new path is dialled through `link::path_dialer::PathDialer`, so the
  Migrate names no transport; `C2sPathDialer` dials as the session's first path was (`Home`, or
  `To` a named address), and `WebTransportPathDialer` one stream of a WebTransport session
  (`PlatformOps::dial_webtransport`; natively, the server's own WebTransport or a relay's edge
  that forwards to its WebSocket), its certificate verified as the session's server's was or
  pinned by hash. A server older than 0.12.16 is answered `MigrateFailure::ServerPredatesMigrate`
  before anything is dialled. The new path
  reuses the old path's header-obfuscation key, so the client writes no key frame on it.
- **A Migrate ends when S's commit is seen**, not when C moves: once S's first swap frame on the
  new path (its `CUTOVER`, or a `REWIND_MARK` after a tampered one) opens, which S writes only after
  it committed. Bound: two seal deadlines (the boundary, then the rewind). Ending at C's move let a
  second Migrate name the link S had not committed yet (`UnknownEpoch`, found by E4).
- **A lost confirmation.** C advances its chain when it writes the confirmation; if S never reads
  it, S abandons the attempt one link behind. Until 0.15.42 C's next resume then named a link S had
  not installed (`UnknownEpoch`), or one a rekey had put there instead (`ProofInvalid`), and the
  session ended. S now remembers the link it answered with for the seal deadline plus the grace,
  as P2P does (P2P.md §6): a proof over it commits that attempt as if it had been confirmed. A
  rekey's link at the same index stays admissible beside it, each only by its own proof. The rule
  is S's alone: nothing on the wire changed, and it holds for older clients too
  (`admission_lost_confirm_tests`, `lost_confirm_e2e_tests`).

## 3. Redial: break-then-make, the zero-RTT path

This is the existing heal (`reattach/heal.rs`), made zero-RTT. Today C waits for `Reattached` to
learn S's count before it sends anything, which costs a full round trip after the transport
handshake.

In v3:

- C writes `Resume { mode: Redial, resend_from: a+1 }`, where `a` is the last count S
  acknowledged (`LINK_ACK`). Straight after it, C writes journal frames `a+1..` and then new data.
- S fences the old stream, as `Ended::Displaced` does today, and takes its final count `k ≥ a`.
- S skips `k − a` raw frames, which need no validation, and processes from `k+1`. This is
  dedup by count. It loses nothing, duplicates nothing, and needs no reorder buffer.
- S answers sealed `Resumed { received: k, r, .. }` and immediately writes its own resends after
  C's bound `received` count, followed by new data. `r` extends the challenge chain (CRYPTO.md
  §3). Both ends move to the new link at commit, never before, so a lost `Resumed` leaves both on
  the old link.
- So S→C traffic resumes after 0.5 RTT and C→S after 0 RTT.
- Commit-on-confirm still applies. If the path was a diversion (THREATS.md), S's writes go to
  the attacker, who cannot read them. They stay in the journal, and C's next attempt resumes from
  C's real count.

### As built (E6, `SWAP_SINCE`)

- C's `resume_once` writes the `Resume` with `resend_from = a + 1` and hands the stream to the
  session at once (`Attempt::Sent`); the heal's progress rides with it (`PendingResume`). The
  session's reader takes the answer as the stream's first frame (`v3::zero_rtt`), seals the
  confirmation and queues it as a raw frame behind the frames already written, then advances the
  chain. A refusal or a failed answer ends the stream, and the heal carries on from that attempt
  (`Unanswered`), so its count and its one unsealed refusal (A6) are the same as at 0.12.15.
- S answers, then reads C's frames until the confirmation, keeping them (at most the journal's
  `max_bytes`, within the seal deadline). On commit it drops `k − a` of them after C's key frame,
  reading on if it kept fewer, and hands the rest to the session as the stream's preface
  (`Preface::Frames`). Nothing is read by the session before the commit.
- S's own resends start at the commit, not with the answer: commit-on-confirm keeps a diverted
  path from receiving anything, so S→C resumes after 1 RTT; C→S after 0.

## 4. Neighbouring code paths

| Code path | Effect of the swap |
|---|---|
| Ratchet and rekey | Untouched. The swap moves bytes, not keys: no `on_session_init` and no `replace_toolset_and_reset`. A rekey frame is an ordinary journaled frame, so a round in flight finishes across the cutover, as `a_rekey_frame_lost_with_its_link_lands_on_both_ends` shows for heal. A round abandoned on one end still refuses (`RekeyAbandoned`). |
| In-flight requests (kernel tickets, multipath ops) | These live above the stream. Their responses ride whichever path is current, exactly once. Multipath's single in-flight request (`server_path.rs:126`) and the agent's windows have no dedup of their own, so the journal's exactly-once guarantee is what protects them. |
| Relayed P2P through the server | The server writes to the target session's outbound queue (`raw_primary_packet.rs:250-296`, `route_packet_to`), not to a stream. The queue survives the swap, so relayed traffic follows it with no change. Relayed packets are sealed for the peer and forwarded as is. |
| Direct P2P, TURN, media | These run on their own routes, with their own make-before-break (`link/p2p/moves.rs`), and are unaffected. On a C2S stream with QUIC datagrams, `primary_stream_quic_conn` is reset per stream in `run_one`. Datagrams in flight during the cutover are lost, which their unreliable class allows. |
| ILM | ILM sits above the session: per-peer ids, cumulative ACKs and dedup against `last_delivered`. It absorbs a loss or a duplicate by itself, but the journal guarantees there are none. |
| `ClaimSession` and orphan sessions (agent) | These are agent-local window ownership and never touch the transport, so they are unaffected. `orphan_sessions` is already unused for cleanup. |
| `SessionAlreadyActive` (agent `connect.rs:155-262`) | Unaffected. The CID and session are the same, and no new login happens. |
| Heal, repath, supervisor (agent) | `RepathSession` becomes a v3 `Redial`. A new `NodeRequest::MigrateSession { cid, endpoint }` starts a `Migrate`. The supervisor calls it once WebTransport is proven, using the server's `wt_route` relay choice (memory `wt-edge-stable-first-upgrade`). A new `LinkHealEvent` step, `Migrated { from, to }`, is for UI and telemetry only. A failed migrate reports nothing to the windows, because the session never left its old path. |
| SDK login displacement (`session_resume.rs`) | Unchanged. `ResumeToken` still identifies the client's own session after a restart. The transcript binds it as well, so a v3 code names its session. |
| Tenant DO (`WorkspaceServerV2`) | Sessions, ratchets and holds live **in the object's memory** (`worker.mjs:5-9`), with no hibernation (`sockets.mjs` uses `WebSocketPair` + `accept`). A second connection reaches the same object: `idFromName(slug)` (`dispatch.mjs:44`), and the WT edge dials `wss://{org}.work.avarok.net/`, which is the same slug. The new path is just another WebSocket accept that `run_inbound` sorts by its first frame. If the object was evicted or redeployed, the answer is `NotHeld` and C signs in with its `ResumeToken` and resume credential. For about one RTT during a migrate, the object holds two sockets per session. |
| Server restart, native | Same as an evicted DO: `NotHeld`, and C signs in. |
| Multi-device accounts | `binding.device` selects the session directly. Today `admit_reattach` tries each device's session of the CID by trial decryption. |

## 5. What "non-blocking" means here

- The server's per-resume work is: a hash map lookup by `(cid, device)`, one AEAD open, one
  FN-DSA verify (about 0.1 ms on wasm), and an O(1) hold update. It runs on the accept task,
  before the session is touched.
- The session's state is never locked under the session manager's lock. That is already the rule
  in `admit_reattach`.
- The cutover happens inside the session's own loop. No other session waits on it, and the old
  path keeps flowing until the frame boundary.
