# Identities and invariants

Part of the [0.13 design](README.md).

## 1. Identities and types

All are newtypes in `citadel_types` (a new module, `edge_ids`, beside its existing `proto` module).

| Type | Repr | Meaning |
|---|---|---|
| `AccountId` (CID) | `u64` | The account. Immutable. |
| `DeviceId` | `[u8;16]` | Enrolled device. `FIRST_DEVICE` (zeros) exists only in 0.12 records and as an alias ([account-directory.md](account-directory.md) §5.4). |
| `BundleEpoch` | `u32` per device | Generation of a device's handshake bundle. Advanced only by compare-and-set. |
| `AuthEpoch` | `u64` | Bumped by password or factor change, recovery, device revocation, "sign out everywhere". |
| `ResetEpoch` | `u32` | Generation of the account's directory chain; raised only by recovery. |
| `DirSeq`, `DirHead` | `u64`, `(ResetEpoch, DirSeq, hash)` | Position in, and head of, the directory chain. |
| `MailKeyEpoch` | `u32` per device | Generation of a device's log-sealing KEM key. |
| `ReplicaId` | `[u8;16]` random | One durable store. Names the ILM send sequence and the log cursor. Never copied. |
| `ReplicaNo` | `u32` | Monotone per (cid, device), never reused. |
| `AttachSecret` | `[u8;32]` chain | The store's link in a hash chain the server tracks. |
| `StorageIncarnation` | `[u8;16]` | Redrawn whenever server storage is restored. |
| `LogEpoch`, `LogSeq` | `u32`, `u64` dense | Position in the account log; the epoch changes only with the incarnation. |
| `ConnectionId` | 127 bits + tag bit 0 | One C2S edge. Never reused. |
| `PairEdgeId` | 127 bits + tag bit 1 | One pair edge. |
| `SessionKey` / `EndpointId` | `{cid, device, connection}` | The existing type, widened. |
| `PairRole` | 1 bit, stored | `Low` or `High`, set once at creation. |
| `StreamId` | `u32` | A lane in an edge. 0 = control. Initiator opens odd ids. |
| `StreamClass` | `u8` | `Control, Signal, App, Doc, AppBody, Log, Chat, Group, GroupBacklog, Bulk, Media`. |
| `Lane` | `u8` in the header | Server-visible priority: `Control, Interactive, Bulk, Media`. |
| `PacketId` | `u64` per (edge, stream, direction) | On the wire. |
| `CarrierEpoch`, `RouteEpoch` | `u32` | Fence a stale carrier or route. |
| `RatchetVersion` | `u32` | Position on an edge's chain. |
| `WindowId`, `WindowGen` | `[u8;16]`, `u32` | One live UI socket to a node, and its fence. |
| `DocClientSlot` | `u16` | Node-issued, per (document, replica, window). |

`DeviceTarget` becomes
`EdgeTarget { One(SessionKey), AllOf(cid), AllOfDevice(cid, device), OthersOf(SessionKey), Replica(cid, device, ReplicaId) }`.
`Newest` and `SessionMap::sole` are deleted. `SessionMap::insert` never displaces.

### How the identities nest

```
Account (CID)
 └─ Device (DeviceId, certified by the account root)
     ├─ Bundle (BundleEpoch)          handshake secret, write-once per epoch
     ├─ Mail key (MailKeyEpoch)       seals log bodies to this device
     └─ Replica (ReplicaId)           one durable store: ILM source, log cursor, attach chain
         └─ Node process              holds the store lock; at most one live edge per replica
             ├─ C2S edge (ConnectionId)      own ratchet, own streams
             │   └─ Stream (StreamId)        own packet ids, own credit
             ├─ Pair edge (PairEdgeId)       own ratchet, stored PairRole
             └─ Window (WindowId, WindowGen) one UI socket; owns App/Doc/AppBody streams and calls
```

What each layer is for:

- **Device** is the unit of trust and revocation.
- **Replica** is the unit of state: the "writer" in single-writer-per-key, and the reader that
  owns a cursor.
- **Edge** is the unit of transport and of ratchet ownership. Edges are disposable.
- **Window** is the unit of UI attention. It never appears in the server's session map.

## 2. Invariants

- **I1 Edge addressing.** Every packet names `(edge, stream)`. Nothing is selected by CID alone.
- **I2 One owner per ratchet.** A `PeerSessionCrypto` is owned by one edge object per end, is
  not `Clone`, is not persisted.
- **I3 Asymmetric roles, stored.** Written once at creation, never recomputed.
- **I4 Linear chains.** Version n+1 is produced only by that edge's manager from n.
- **I5 Identity is read-only.** A bundle record is write-once. A new epoch is installed only by
  compare-and-set.
- **I6 Handshake cost follows authentication.** No KEM, reservation or tenant token is spent on
  a SYN that has not opened under a listed bundle. The only exception is the bootstrap SYN: it
  needs a valid cookie and is charged to `bootstrap_rate`, which is separate from every other
  budget (D11).
- **I7 No displacement.** An edge ends only by its own close or expiry, a supersede naming it,
  a stale `AuthEpoch`, revocation, or a proven fork.
- **I8 Nonce separation.** The nonce input is `(version, direction, stream, packet id)`.
- **I9 Header binding.** The 96-byte header is AEAD associated data once an edge is keyed.
- **I10 Stream independence.** No stream's credit depends on another stream's consumer.
- **I11 Make-before-break, idempotently.** A move installs and verifies the new attachment,
  then commits on a dedicated confirm message that is bound to the exact proposal and to a
  strictly greater epoch.
- **I12 Log monotonicity.** A replica is delivered every entry of its audience in order, or is
  told `LogGap`.
- **I13 Idempotent apply, never drop.** A cursor never moves without, in the same store
  transaction, one of: the entry's effects, a `SyncDebt`, a `ParkedEntry`, or a `KeyDebt`.
- **I14 One writer per store, and one live edge per replica.**
- **I15 Bounded sums.** Every per-item limit has a total, on both sides, including CPU.
- **I16 Version exactness.** A node takes part only with `0.13.x`.
- **I17 Delivery-based key retirement.**
- **I18 Ownership is durable and explicit**, and moves only by a fenced transfer that can abort.
- **I19 No window gates its own opener, and every control frame is acknowledged.** Stream 0 is
  exempt from windows and has its own cumulative acknowledgement and journal.
- **I20 Signed shared state has one sequencer, no implicit removal, and authority-ordered
  conflict resolution.**
- **I21 Settled means "accepted, and you will be told".**
- **I22 Security state is never additive.**
- **I23 Durable before visible.** A replica-scoped counter (ILM id, HLC, CRDT clock, attach
  secret, cursor ack) is persisted with strict durability before any value derived from it
  leaves the node.
- **I24 Authenticate before dedupe.** A frame occupies its `(source, id)` slot only after its
  signature verifies.
- **I25 Liveness never decides identity.** No timeout, ping or missed beat grants one party
  another's identifier.

### Where each invariant is enforced and tested

| Invariant | Enforced in | Gate group in [test-plan.md](test-plan.md) |
|---|---|---|
| I1 | Header fields; `PairEdgeId` route table; the structure script | Structure; Edges and moves |
| I2, I4 | Type system (`!Clone`, no serde); one `RatchetManager` per edge | Crypto and handshake |
| I3 | `PairRole` in the signed transcript and every re-root message | Edges and moves |
| I5 | Compare-and-set on `bundle_epoch` | Crypto and handshake |
| I6 | SYN admission order | Crypto and handshake |
| I7 | The single admission step; no `insert` displacement | Edges and moves |
| I8, I9 | Nonce derivation; AEAD associated data | Crypto and handshake |
| I10 | Per-stream absolute credit; per-window App streams | Streams and flow control |
| I11 | Typed MACs and dedicated confirms | Edges and moves (model check) |
| I12, I13 | Log read protocol; store transaction | Stores and log |
| I14 | Store lock, store fence, probe test, attach chain | Stores and log; Credentials and theft |
| I15 | Limits table in [server.md](server.md) | Streams and flow control |
| I16 | First-frame version peek | Cutover |
| I17 | Mail-key deletion rule | Mail keys |
| I18 | Fenced seat transfer | Groups (model check) |
| I19 | Control journal, `CTRL_ACK` | Streams and flow control |
| I20 | Directory compare-and-set and authority resolution | Directory |
| I21 | `Expired`, `FrameRefused`, per-target settlement | Stores and log |
| I22 | Rollback contract | Cutover |
| I23 | Strict-durability reservations | Stores and log; Windows and documents |
| I24 | Receive order in chat delivery | Stores and log |
| I25 | Window attach rule | Windows and documents |
