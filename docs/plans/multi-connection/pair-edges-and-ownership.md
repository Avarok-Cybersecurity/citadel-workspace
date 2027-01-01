# Pair edges, moves and durable ownership

Part of the [0.13 design](README.md). Covers §4.6, §4.7 and §4.8.

## 4.6 Pair (P2P) edges

**When.** On demand only: a foreground conversation, a call, a transfer, a replica sync. An
unused pair edge closes after `pair_edge_idle`.

**Create.** `PeerConnect { to: cid_B, purpose, attempt: Ticket, nonce_a }`.

- **Call:** the server rings every edge of B; first accept wins.
- **Chat, Transfer, Sync:** offered to one endpoint. Correctness never depends on which
  answers, because every durable frame is also in the log.

**Rate limits.** Server buckets per (source, destination) account (`peer_connect_rate`,
`call_ring_rate`). Receiver constants (`PEER_CONNECT_RECV = 6/min`, `CALL_RING_RECV = 3/min`).
Refusal: `PeerConnectThrottled`.

**Id.**
`PairEdgeId = derive_key("citadel/0.13/pair/edge-id", EndpointId_low ‖ EndpointId_high ‖ nonce_low ‖ nonce_high)`,
top bit set, verified inside the signed key exchange. The server cannot choose it.

**Role.** `PairRole` is written at creation, covered by the signed transcript, never
recomputed, and carried and checked in every re-root message. This replaces
`pair_role::follows` computed from CID order at use (`peer/pair_role.rs:1-16`), which has no
answer when both ends are the same account.

**Route.** `RelayRoute { id, a, b, epoch }` in a server-global
`HashMap<PairEdgeId, RelayRoute>`. This is the S4 fix: today each session keeps one route per
peer CID (`state_container/mod.rs:234`; `state_container/relay_route.rs:65-81`), so a second
device of the peer overwrites the first device's route.

**Key exchange.** The existing relayed KEM and signed stages, with seal context
`"citadel/0.13/pair/edge" ‖ PairEdgeId ‖ endpoints ‖ role bits`. The signing device must be
`Current` in the verifier's directory, not `Suspended` and not superseded by a `DeviceRekeyed`.
`pair_resume_key` is derived once from version 0.

**Directory conditions (closes R10, V4).**

- To open, rekey or send on a pair edge, a node must hold a head for the other account under
  which the peer device is *fresh* ([account-directory.md](account-directory.md) §5.3). A Held
  or Parked edge is not excused.
- Each pair rekey and each replica-sync hello carries the sender's own `DirHead` and its view
  of the peer's. A hash mismatch at an equal seq, or a higher seq, triggers an immediate tail
  exchange directly between the two peers over that edge.
- A node that cannot establish freshness within `revocation_max_age` closes its pair edges to
  that account and uses the log.

**Relay is hop-by-hop.** `RELAY_LIMIT { pair_edge, limit }` (absolute) is granted only as the
recipient's carrier drains. A direction buffers at most the route buffer plus 16 KiB of control
plus the Media queue.

**Media is granted by the server and policed against the grant (closes R49, V42).**

- Media is admitted only on a route whose purpose was Call. The accept carries `media_rate`.
- **The policer compares each route with its granted `media_rate`, never with measured
  throughput.** Measured throughput on an idle connection is the media itself.
- The total Media for one recipient edge is capped at `media_share × max_bw`, where `max_bw` is
  the probed capacity estimate. Until an estimate exists the granted rate is allowed.
- Excess is dropped at the server. `lane = Media` on a non-Call route resets the route with
  `ClassAbuse`.

**"Already connected"** means a live pair edge between these two `EndpointId`s.

## 4.7 Moves

All follow I11 and the typed MACs of [connection-and-streams.md](connection-and-streams.md) §4.2.

1. **Carrier swap:** §4.2.
2. **Path move of a pair edge:** the existing `PATH_MOVES`, fenced by `RouteEpoch`.
3. **Re-rooting a pair edge.**
   - **Propose.** `PairReRoot { id, my_current, target, new_endpoint, nonce_p, role, mac }`,
     with `target > my_current`.
   - **Accept.** The peer verifies and answers
     `PairReRootAccept { target, nonce_p, nonce_a, mac }`, whose MAC covers `H(proposal)`.
   - **Confirm.** `PairReRootConfirm { target, nonce_p, nonce_a, mac }`. The peer commits only
     on a confirm whose two nonces and proposal hash match its pending record.
     - A confirm or half-accept from an earlier proposal has a different label or proposal hash
       and commits nothing.
     - If the mover proposes (X, E1) and then (X+1, E2), a replayed X-valued MAC cannot confirm
       either.
   - **Refusal** echoes `nonce_p` and carries the peer's current epoch.
   - **Both ends at once.** `Low` commits first; `High` re-proposes.
4. **Parking.** When a C2S edge closes, its routes are parked for `pair_park`. Peers get
   `PairEdgeParked`, then `PairEdgeClosed`.
5. **Route unknown to the server (after a DO eviction).**
   - Each end presents a `PairReRoot`; the server cross-forwards.
   - Each answers `PairReRootAccept` under label `/half-accept` with
     `agreed = max(my_current, their my_current) + 1`.
   - The route is installed when both confirms name the same `agreed` and both proposal hashes.
   - Half-routes: at most 32 per presenting edge; the newest is refused with `Busy`;
     `half_route_ttl`.

A malicious server or on-path party can deny a move. It cannot redirect, duplicate or
desynchronise one.

### Re-root state machine (each end)

```
Stable(epoch e)
  ├─ I propose (target t > e) ──────────────→ Proposed(t, nonce_p)
  │     ├─ Accept(t, nonce_p, nonce_a) ok ──→ send Confirm ─→ Stable(t)
  │     ├─ Refuse(nonce_p, current c) ──────→ Stable(e), re-propose with target > max(c, t)
  │     ├─ peer's Propose arrives, I am High → abandon mine, handle theirs
  │     └─ timeout ─────────────────────────→ re-propose with target t+1
  └─ peer proposes (t > e, MAC ok) ─────────→ Pending(t, nonce_p, nonce_a), send Accept
        ├─ Confirm(t, nonce_p, nonce_a) ok ─→ Stable(t), route switched
        ├─ identical Propose again ─────────→ identical Accept
        └─ a higher Propose ────────────────→ replace Pending
```

## 4.8 Durable ownership

### Group seat

`GroupSeat { group, member, state: Unassigned | Held(holder) | Transferring { old, new, through_seq, expires }, seat_epoch, claim_hash }`.

- A `SeatClaim` is a hash chain per seat, carrying the claimant's `DirHead`. A processor accepts
  only a claim that extends the seat's current claim and whose signer is `Current`.
- Key material is routed with `EdgeTarget::Replica(holder)`, or logged as a `Signal` entry
  naming the holder. This replaces `DeviceTarget::Newest` (`session_map.rs:59-68`;
  `group_broadcast.rs:1434, 1495, 1630`).
- The seat never moves because an edge closed.

### Hand-off: the server fences first, and the transfer can abort

Closes R12, R20, V16.

1. **Fence.** The old holder asks; the server compare-and-sets the seat to
   `Transferring { new, through_seq, expires }`. `through_seq` is the last key material routed
   for that (group, member). From this instant the server queues that member's key material
   instead of routing it.
2. **Move.** The old holder seals its state, folded exactly through `through_seq`, to the new
   holder over a same-account pair edge. It keeps its own copy. The new holder applies the
   state and cursor in one store transaction.
3. **Commit and swap, one server transaction.** The new holder issues the mandatory update
   commit, which carries `seat_epoch + 1`. The server sequences group commits. In one
   transaction it:
   - validates that the commit extends the group's current epoch;
   - accepts it;
   - swaps the seat to `Held(new)`;
   - re-addresses the queued key material to the new holder.
4. **Abort.** If the transfer expires, or the commit is refused, the seat returns to
   `Held(old)` and the queued key material is released to the old holder in order. A refused
   commit is typically stale because a foreign commit was sequenced first. The old holder never
   stopped being able to process, so it resumes. The new holder discards the state.
5. **Finish.** The old holder deletes its state only on seeing the accepted commit.

At no step does the seat name a holder who cannot decrypt. Model-check cases: a crash of each
party at each step, and a foreign commit at each step.

**Rejoin.** If the directory shows the holder retired or revoked, another replica publishes a
`KeyPackage` with a `SeatClaim` extending the chain, and is re-admitted.

**Seat liveness.** After `seat_idle` without acknowledgement of `Signal` entries, the server
prompts a sibling replica to rejoin.

### Unassigned seats (after migration)

Closes R33, V36.

- **Routing target.** Key material for an unassigned seat is appended to the member's account
  log as `Signal` entries, one per current device, in order. Nothing is dropped. At claim they
  are re-addressed to the holder.
- **Provisional claim.** The server accepts a claim from the replica that presents the legacy
  group cursor equal to the server's record for that member. First match wins, as for mailbox
  inheritance.
- **Verification by any member.** The claim carries a MAC under a key exported from the
  group's current epoch secret. Every member's commit processor can check it; the owner need
  not be online. A processor that sees a provisional claim fail this check rejects it, and the
  seat returns to `Unassigned`.
- **Nobody holds the leaf.** Under 0.12 the newest device took key material, so the state may
  be on a device that never upgrades. After `seat_claim_window` with no valid claim, any
  replica of the member takes the rejoin path, which an unassigned seat permits. Re-admission
  can be done by any member with add rights.

**Residual limit.** Non-holder devices read group traffic exactly as in 0.12.

### Calls and media

Ownership is `(PairEdgeId, WindowId)` in the node. A window closing ends its calls with
`CallEnded { reason: WindowClosed }`; an edge closing makes the server send
`CallEnded { reason: EdgeClosed }`. No goodbye has to be handed to another tab.
