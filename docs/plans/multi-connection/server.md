# Server: sessions, kernel, limits and storage incarnation

Part of the [0.13 design](README.md). Covers §9.

## 9.1 Sessions

- `SessionMap` is `by_cid: HashMap<u64, Vec<(DeviceId, ConnectionId, V)>>`. Presence is "any
  Open edge of the cid".
- Peer-layer side maps are rekeyed by `SessionKey`, except `message_groups`. The `init_time`
  incarnation is deleted.
- In the DO, the synthetic peer address (a wrapping `u32` counter mapped into `100.64.0.0/10`,
  `deploy/tenant-worker/server-wasm/src/lib.rs:234-241`) is replaced by
  `accept_injected(stream, carrier: CarrierId, client_ip, kind)` with a `u64` counter.
- **After a DO eviction** every edge is gone; the log, directory, replica table, seats and
  identity survive.
  - Clients redial with jitter.
  - Cookie-bearing SYNs that open bypass the failed-open bucket.
  - Pair edges return by half-routes with no KEM.

## 9.2 Workspace kernel

| Today | 0.13 |
|---|---|
| `ConnectedAccounts` by CID with generations | By `SessionKey`. |
| `exclude_cid` | No exclusion; the acting window drops its echo. |
| `BroadcastAudience::Session(cid)` | `Edge(SessionKey)`, `Window(SessionKey, WindowId)` and `Account(cid)`. |
| iHTTP relay keyed `(cid, install, stream)` | Keyed `(SessionKey, WindowId, install, stream)`; bodies on `AppBody` streams. |
| One rate bucket per CID | Two buckets, both must admit: per account and per edge. |
| Typing and read-cursor gates per `(group, cid)` | Per `(group, SessionKey)`; the read cursor is max-merge. |
| All nodes under one JSON key | One row per node, with a per-workspace `rev` and a bounded change journal. |
| Lagged broadcast receivers only logged | Revisioned resync. |

**Resync without a storm.** Each scope has a revision.

- A lagging edge gets one coalesced `Resync { scope, rev }`.
- The client refetches after jitter, at most once per `resync_min_interval`, with
  `GetTreeDelta { since_rev }`.
- A snapshot is serialised once per revision, shared, and sent on an `AppBody` stream under
  credit.

## 9.3 Limits and budgets

Every "operator" value is required configuration with no default. The protocol values are
ceilings.

| Limit | Value | On breach |
|---|---|---|
| Server memory | fixed pools and a capped arena, below | `Busy` for new edges, streams and routes. |
| Memory budget per account (includes retained ratchet versions) | operator | Same, for that account. |
| **CPU-cost bucket per account** (KEM, signature, symmetric trial, directory verification) | operator | The work is deferred with `Busy` or `REKEY_DEFER`; never an edge close. |
| Send budget per edge / per account | operator | The request is refused with `Busy`. |
| Edges per device / per account | 8 / 32 | The order below. |
| Live edges per replica | 1 | Fork test. |
| Slots reserved for step-up logins | 4 of the account cap | Non-step-up logins refused at 28. |
| Per-source SYN rate; failed opens per (source prefix, CID) | operator | `SynRetry`, then a clamped `Busy`. |
| `bootstrap_rate`, per tenant and per source | operator | `Busy`. |
| Pending handshakes per device | 4, 30 s | Sealed `Busy`. |
| Handshake rate per (cid, device), then per tenant | operator | Sealed `Busy`. |
| Peer-initiated rekeys per edge | 1 per `rekey_min_interval` | `REKEY_DEFER`. |
| Directory appends, by kind | [account-directory.md](account-directory.md) | `DirectoryThrottled`. |
| Streams per edge and per window | [connection-and-streams.md](connection-and-streams.md) §4.4 | `REFUSED`. |
| Relay buffer per route direction | model-sized + 16 KiB control + Media queue | Credit withheld. |
| Media rate per route; Media share per recipient edge | operator | Dropped at the server. |
| Pair edges per C2S edge / per account pair / per tenant | 32 / 4 / operator | `TooManyPairEdges`. |
| `PeerConnect` and call-ring rates | operator, plus receiver constants | `PeerConnectThrottled`. |
| Half-routes per presenting edge | 32 | Newest refused with `Busy`. |
| Replicas per device | 8 durable + 4 probationary | `TooManyReplicas`. |
| Log bytes, entries, retention, idle expiries, wake rates | operator | [server-log-and-cursors.md](server-log-and-cursors.md). |
| wt-edge bytes per session and per source | operator | Backpressure; never a session close. |
| Tenant carriers | two pools, below | A distinct "workspace is full" refusal. |

**At the edge cap, after STAGE0 succeeds, in this order:**

1. Apply `supersedes` and `replace`.
2. Evict the longest-Held edge of that device.
3. Probe that device's Open edges and evict any that do not answer.
4. If still full and the factor is step-up, admit a `Manage` edge (one per device, five
   minutes, not counted).
5. Otherwise refuse `TooManyConnections` with the edge list.

### Memory

Closes R46, R53, V48. Admitting against `memory.buffer.byteLength` degrades for good: linear
memory never shrinks, and the DO never restarts while agents stay connected.

- **Every pool is preallocated at boot to its budgeted size.** Pools hold stream windows, route
  buffers, journals, ratchet toolsets and nonce-table slots. Admission is against free pool
  slots.
- **Everything else uses one fixed arena with a hard cap** (`server_scratch_bytes`): encode
  buffers, SQL result sets, snapshots, migration chunks, KEM and signature scratch. A request
  that cannot get arena space fails individually with `Busy`. Linear memory does not grow past
  `pools + arena + wasm_headroom`.
- **Self-heal.** If the arena's high-water mark stays above `scratch_restart_threshold` for
  `scratch_restart_window` (fragmentation), the DO drains and restarts:
  1. sealed `Busy` to new work;
  2. each edge closed with reason `ServerRestarting`, which clients treat as an immediate
     jittered redial without backoff growth;
  3. the DO aborts and starts clean.
- Configuration is refused at start if the pools and arena do not fit the measured isolate
  limit.

### Tenant carriers

Closes R41, V45. The Worker cannot see inside STAGE0, so the cap must not be spent before
authentication (today `meter.admits(connections_max)` refuses the upgrade before the node sees
a byte, `deploy/tenant-worker/worker.mjs:238-241`).

- **Pool 1: unauthenticated carriers.**
  - Small (`preauth_carriers_max`) and limited per client address.
  - Each is closed if no `HandshakeComplete` arrives within `preauth_deadline`, and at the
    first invalid frame.
  - Idle sockets from one address cannot take anyone's place.
- **Pool 2: authenticated edges.**
  - `connections_max` is charged only when the node reports
    `HandshakeComplete { carrier, role }`.
  - Roles `StepUp` and `Manage` draw from `connections_reserved`, so an owner can always get in.
  - **The count is per edge, not per socket.** A `Reattach` carrier for an existing edge
    replaces that edge's old carrier in the count. The node closes the old socket when the swap
    commits. A full tenant therefore reattaches without a new handshake.
- Before cutover, edges per seat are measured on production. `connections_per_seat` for 0.13 is
  set from that figure in the same deploy, with the reason recorded in `plans.mjs`.
- The tenant-full refusal reads "This workspace has reached its connection limit".

Because an edge belongs to a node and not to a tab (D1), the socket count per seat grows with
nodes (agent, in-page host, phone), not with tabs.

## 9.4 Storage incarnation: surviving a restore

Closes V27. 0.13 adds server state that clients and peers remember and that must only move
forward: the directory chain, attach chains, `cred_gen`, `LogSeq` and bundle epochs. A restored
backup rewinds all of it. Self-hosted operators restore backups routinely.

- **`storage_incarnation`** is a random value, sent in `CHALLENGE`, `SUCCESS` and `LogHead`.
- **Detection.** The server writes a monotone heartbeat counter both into the main storage and
  into a store the restore does not cover. For the DO that is a separate tiny Durable Object;
  for self-hosted it is a file outside the data volume, required configuration. At start, a
  main counter below the outside counter means a restore, and the server draws a new
  incarnation and a new `LogEpoch`. The operator's restore procedure also sets it explicitly.
- **On an incarnation a client has not seen before:**
  1. **Directory.** Entries are self-authenticating.
     - Before the server sequences anything new for an account, it asks each attaching device,
       and each peer that names a higher head, for the tail it holds. It adopts the longest
       chain that is valid under the authority rules.
     - Until at least one of the account's own devices has attached, its directory is read-only
       (`DirectoryReconciling`).
     - `AuthBump`, `DeviceRevoked` and `DeviceRekeyed` entries in the adopted tail are
       re-applied: `auth_epoch` is raised, and revoked devices' bundles and credentials are
       deleted.
     - No peer sees an equivocation.
  2. **Attach chain.** A mismatch is answered with `StepUpRequired` and a re-issued chain. No
     alarm, no `SecurityNotice`.
  3. **Log.** A cursor above the head, or of an older epoch, gets `LogGap` and a `SyncDebt`.
     Senders whose rows were settled against entries the restore removed are covered by replica
     sync on the recipient side. Senders re-send rows not yet acknowledged by a receipt, and
     dedupe makes that safe.
  4. **Bundle.** A client holding a newer bundle than the server falls back to the bootstrap
     admission, verifies the server by signature, and re-derives.
  5. **Seats and groups.** The seat chain is re-uploaded like the directory; group epochs are
     re-established by the holders' next commits.
- **What a restore can still undo.** A password changed after the restore point: the old
  verifier is back. The re-applied `AuthBump` tells the server this happened; it marks the
  account `auth_record_restored` and shows every device "This workspace's server was restored
  from a backup. Change your password."
- **Gate.** A CI job restores the docker server volume and the DO to a pre-activity snapshot
  and asserts three things: no equivocation alarm; no `SecurityNotice`; every account back in
  with one password entry.
