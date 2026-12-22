# Stores, replicas, node hosts and windows

Part of the [0.13 design](README.md). Covers §6.

## 6.1 One writer per store, one live edge per replica

**Durability (I23; closes V15, V20).**

- "Strict" means an IndexedDB transaction opened with `durability: "strict"`, or an fsync'd
  write for the installed agent's files.
- Every replica-scoped counter is reserved ahead in blocks. Before using any value, the store
  persists `value + RESERVE` strictly; on start it resumes above the reservation.
  - ILM source id: `ID_RESERVE`.
  - HLC counter: `HLC_RESERVE`.
  - CRDT clock: `CLOCK_RESERVE`.
- `LogAck`, `AttachConfirm` and the settlement of an outbox row are sent only after a strict
  commit of what they report.

**Fences.**

1. **Local exclusive lock**, taken before a node opens any edge.
2. **Store fence.** `store_fence` is incremented at start; every write transaction asserts it.
3. **One live edge per replica (V6).**
   - An admission for a replica that already has an Open edge must name that edge in
     `supersedes`.
   - Otherwise the server sends the existing edge a `PROBE`. If it answers, two presenters are
     proven: this is a fork. If it does not answer, it is evicted as dead.
4. **Attach chain (R17, V6, V20).** The store holds a secret `s_n`. The server holds
   `c_n = H(s_n)` as *current*, and the previous confirmed commitment.
   - In `PROOF` the store reveals `s_n` and commits `c_{n+1} = H(s_{n+1})`. It has already
     persisted `s_{n+1}` strictly.
   - The server classifies the presentation:

| Presented | Meaning | Outcome |
|---|---|---|
| `s_n`, first time | Normal. | `SUCCESS`; `c_{n+1}` pending. |
| `s_n` again with the same `c_{n+1}`, the unconfirmed issuance's edge closed, first such retry | A lost confirm. | The same answer. |
| `s_n` again with a different `c_{n+1}` | Two holders of `s_n`. | Fork: the theft path. |
| `s_n` again with the same `c_{n+1}`, a second consecutive unconfirmed issuance | A holder that withholds its confirm. | Fork. |
| `s_{n−1}` (the previous confirmed), valid `device_sig`, no live edge for the replica | A store rolled back by a crash or a restored backup. | `ReplicaRolledBack`, below. |
| Anything older, or unknown | | `StepUpRequired`; after step-up, a new replica. |
| Any mismatch as the first presentation in a new `storage_incarnation` | The server was restored. | `StepUpRequired` and a re-issued chain; no alarm. |

   - **Before `AttachConfirm` the edge is restricted like a `Manage` edge.** No App, Doc, Log,
     Chat or pair traffic; no credential issued; no mail-key wrap; no supersede of another
     replica's edge. It expires after `attach_confirm_timeout`. A copy that never confirms
     therefore never reads or writes anything.
   - **Confirm.** The store commits `s_{n+1}` as current and its `confirmed_through` watermark
     (HLC, every document clock, the ILM id) strictly, then sends `AttachConfirm`. The server
     promotes `c_{n+1}` and keeps `c_n` as the one confirmed predecessor.

**`ReplicaRolledBack` (V20).** An ordinary crash must not look like theft.

- The store is told it rolled back. It draws a new `ReplicaId`, re-authors everything issued
  after its `confirmed_through`, writes a `SyncDebt` from its cursor, and shows a local notice
  only.
- The server marks the old lineage `rolled_back`. **If the secret `s_n` of that lineage is
  later presented validly, two holders are proven** and the full theft path runs. A thief using
  a one-generation-old copy gains at most the time until the owner next connects.

**A copy that worked before detection.**

- A node sends no replica-identified write (ILM frame, HLC-stamped value, CRDT op) until one
  admission in this process lifetime is confirmed. Offline writes are queued locally.
- On `ReplicaForked` or `ReplicaRolledBack` the store re-authors everything issued after
  `confirmed_through`: LWW writes are re-stamped, pending CRDT ops are re-encoded under a new
  client id, and the unsent outbox is re-enqueued under the new source with unchanged message
  ids.
- Equal LWW stamps fall to a deterministic content tiebreak ([data-sync.md](data-sync.md)).

Where strict IndexedDB durability is unavailable or unaffordable, the default is larger
reservation blocks, and every start is treated as a possible rollback: compare with the
server's `acked` and the peer frontier before sending.

## 6.2 Replica lifecycle

- **Registration** is a `ReplicaRegistered` entry, written at the first admission that attaches
  a store. It triggers a mail-key rotation.
- **Probation.** A new replica reads and sends but holds no retention. It becomes `Durable`
  when it re-attaches from a later process lifetime, or at once on the installed agent. Caps:
  8 durable and 4 probationary per device.
- **Retirement is on idleness alone.**
  - A probationary replica idle past `probation_idle_expiry` is retired.
  - A durable replica idle past `replica_idle_expiry` is retired whatever it has unread.
    Configuration is refused unless `replica_idle_expiry ≥ log_retention`.
  - A durable replica idle past `retention_ack_idle` stops counting toward retention rule 2.
  - "Remove a browser" works from any stepped-up edge.
  - A node retires itself at sign-out.
- **Retirement by the owner says what is lost (V25).** Before "Remove a browser" or a
  replace-oldest, the UI lists what that replica alone may hold (unsent messages, 1:1 document
  edits no sibling has acknowledged) and offers "Sync first" while the replica is reachable.
- **At the cap:** `TooManyReplicas { replicas }`, with replace-oldest.
- **A retired replica that returns** gets `ReplicaRetired` at its attach. It keeps its content,
  registers as a new replica, re-sources its outbox, and resolves a `SyncDebt`. Its 1:1
  document replicas merge by state vector.
- **Receivers never drop.**
  - Every frame names the `DirHead` that authorises its source. A receiver with an older
    directory fetches the tail first. If it cannot, it writes a `ParkedEntry` and applies it
    later.
  - A retired source is frozen, not deleted: its frontier is kept as a closed watermark for
    `log_retention`.
  - A frame that must be refused produces `FrameRefused { source, id, reason }` to the sender's
    log.

## 6.3 Node hosts and windows

A **node** is one SDK process and one store writer: the installed agent, the in-page agent, or
a phone. It holds its accounts' edges whether or not any window is attached; "an account with
no window" is the node's normal state, not an orphan.

- **Windows.** A node holds a set of live `WindowId`s per account. Responses go to the asking
  window. Events go to every window from a node-local durable event log, with a cursor per
  window.
- **One live socket per `WindowId`; liveness never decides (closes R22, V43; I25).**
  - Each window has a `WindowGen` and a sealed token that the node rotates on every attach.
  - **A socket presenting a token whose window's previous socket is still open at the transport
    level always gets a fresh `WindowId`, fresh document slots and a new token.** It makes no
    difference whether the old socket answers anything. A frozen, throttled or busy original
    keeps its identity, and the duplicate becomes a new window.
  - **A token whose previous socket is closed resumes the window.** The node bumps `WindowGen`
    and rotates the token.
  - A thawed original whose socket was closed while it was frozen, and whose window was since
    resumed, reconnects with a stale generation. It is issued a fresh `WindowId` and slots, and
    re-encodes its unacknowledged document ops under the new client id (`WindowForked`, the
    same path as `ReplicaForked` for one window).
  - A write carrying a stale `WindowGen` is refused.
- **Mutations.** The server excludes nobody from a broadcast; the acting window drops the echo
  by request id.
- **SharedWorker.** Named `citadel-node-<build id>`. A new build's worker asks the old one to
  flush and release the store lock. After `worker_handover_timeout` it takes the lock with
  `steal: true`, and the store fence stops the old one.
- **Where SharedWorker does not exist** (Chrome for Android, for one): single-window mode
  behind the store lock, with "Use this tab instead" in other tabs (D2).
- **Stores get new names; nothing 0.12 opens is bumped.**
  - 0.13 stores live in new IndexedDB databases (`citadel-0.13-…`).
  - The 0.13 node copies from the 0.12 database read-only, under the existing store Web Lock.
  - The 0.12 databases are deleted in 0.14.
- **WebRTC.**
  - Each window hosts the peer connections for its own calls.
  - Where `RTCDataChannel` transfers to a worker, the pair-edge data channel lives in the node.
    Elsewhere one window hosts data-channel paths under the Web Lock `citadel-rtc-host`.
  - **A frozen host.** A missed heartbeat moves the path to relay first; then another visible
    window takes the lock with `steal`. This changes only who carries bytes. It does not
    transfer an identifier, so it is consistent with I25.
- **Single firing** (reminders, idle install, auto-connect polling) uses Web Locks per browser,
  the pattern already in `calendar/runner-lock.ts`, `admin-requests/boot.ts` and
  `cdoc/collab/instance-locks.ts`.

### What a tab does at start

```
1. Find a node: installed agent socket, else SharedWorker port, else host the node itself
   (taking the store lock; refused → "Use this tab instead").
2. Attach: present the sealed window token, if any → WindowId, WindowGen, fresh token.
3. For each account the node holds: subscribe from the window's event-log cursor.
4. For an account the node does not hold: Connect (password, passkey or credential) →
   the node opens the edge; the window attaches to it.
```

No election, no claim, no takeover. Closing the tab closes one socket.
