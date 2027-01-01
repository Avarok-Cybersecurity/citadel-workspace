# Data sync: decision per data class

Part of the [0.13 design](README.md). Basis: code maps of `eaf43428c` plus spot checks. Nothing
was built or run, so every performance figure is an estimate with its assumption stated. Where
this file and [server-log-and-cursors.md](server-log-and-cursors.md) differ on the log's shape,
the log file wins (section 6 below lists the amendments).

Paths are abbreviated to a suffix that is unique in the tree: agent files are under
`citadel-internal-service/citadel-internal-service/src/kernel`, server-kernel files under
`citadel-workspace-server-kernel/src`, page files under `citadel-workspaces/src/lib`.

## 1. Verdict on the coordinator's position

| Claim | Verdict | Correction |
|---|---|---|
| OT is unusable because the server only relays E2E ciphertext | **Premise refuted, conclusion stands** | The server reads workspace documents, the tree, node chat, roles and app KV, so OT is possible there. It is still rejected, for the reasons in section 2. |
| LWW + fractional indexing for tree, settings, roles, reactions, read markers, canvases | **Partly refuted** | Tree and roles need a server sequencer with preconditions, not a merge. Read markers need a max-register, because LWW is what moves them backwards today. Fractional indexing is needed only where reordering exists, which today is nowhere. LWW is right for settings, reactions and canvases. |
| Full CRDT only for co-edited rich text | **Confirmed** | Two defects need fixing in this release: client ids minted per open, and GC off. |
| Chat as a per-account append-only log with a cursor per connection | **Confirmed with two corrections** | Log bodies are sealed per device, so every sealed entry has a device audience. The cursor belongs to the durable store that applies the entries, not to the connection. |

The rule that replaces "CRDT vs OT vs LWW" is: **choose by who can order the writes.**

- **A plaintext server orders them** (tree, roles, node chat, app KV): use a server-sequenced
  log or compare-and-set. No merge structure is needed, and global invariants such as "at least
  one role manager" can only be kept this way.
- **Nobody can order them** (E2E, offline, several replicas of one account): use a merge
  structure. Use the cheapest one that fits: max-register, then LWW map, then sequence CRDT.
- **Immutable data** (identity, sealed file bytes, sent message bodies): no model is needed.

## 2. Why not OT, and where the speed actually is

OT is rejected on four grounds, none of which is server blindness:

1. **It would be a second engine.** 1:1 chat documents, conversations and RE-VFS are E2E, so OT
   cannot cover them. We would keep `cdoc-crdt` anyway and maintain two rich-text engines.
2. **Offline replicas.** OT needs every client to rebase against a central history. A phone's
   in-page agent that returns after days forces the server to keep an unbounded op history or
   refuse the client.
3. **P2P documents have no centre.** 1:1 chat documents sync agent to agent with no server.
4. **The speed-up is small.** OT's advantage is client memory, since it stores no per-character
   ids. On the public crdt-benchmarks B4 trace, a Yjs-style encoding of a ~105 kB document is
   ~160 kB (quoted from memory, not measured on our engine). Wire ops are small in both models,
   and local apply is microseconds in both.

The real costs in today's code are elsewhere, and all are fixable without changing model:

| Cost today | Size (estimate) | Fix |
|---|---|---|
| A fresh CRDT client id on every document open, never retired | +1 state-vector entry per open; a 5-person team at 10 opens a day reaches the 4,096 cap (`provisioning.mjs:148`) in about 80 days, then appends are refused permanently | Stable leased client ids (class 1) |
| Document GC is `never` | Tombstones and the client table grow without bound | Enable GC behind acknowledged seqs |
| The whole tree is one JSON key rewritten per change | 5,000 nodes at 0.3–1 kB is 1.5–5 MB serialised per rename | One row per node (D9) |
| Workspace broadcasts drop on lag (capacity 100, only logged) | Silent staleness, fixed by reload | Resync marker (class 8) |

## 3. Shared primitives

- **`ReplicaId`**: 128 random bits drawn when a durable store is created. It is never copied; a
  store created by copying another draws a new one. This is the "writer" in
  single-writer-per-key.
- **Stamp** = `(wall_ms, counter, ReplicaId)`, a hybrid logical clock, totally ordered.
  - It replaces the bare wall clock (`edited_at`, `at`, `updatedAt`), where skew decides and
    ties keep "whichever copy is held".
  - A plain Lamport counter is not enough: an offline device's later write would lose to older
    writes it never saw.
  - A receiver refuses stamps beyond `now + max_skew`. `max_skew` is explicit configuration
    with no default.
- **Cursor rule**: a cursor is committed in the same store transaction as the effects of the
  entries it covers. Delivery is at-least-once and apply is idempotent.
- **Two-level dedupe**: the transport dedupes by authenticated `(source, id)`; the application
  dedupes by stable message or object id.
- **Principal ownership**: every LWW key in an E2E class is owned by one principal (the sender
  for an edit, the reactor for a reaction). Concurrency is only among that principal's own
  replicas, so a hostile stamp can pin only its author's own keys. The one exception is RE-VFS
  peer-pair trees, where the skew clamp matters.

## 4. Decision per data class

| # | Class | Server reads it? | Model | Change in this release |
|---|---|---|---|---|
| 1 | Workspace documents, pages, node chat documents | Yes | `cdoc-crdt` over the per-document append log with `since_seq` cursors | Leased client ids; GC on; limiters per edge under a per-account cap. |
| 2 | 1:1 chat documents | No | Same CRDT, hello / state vector / diff; title LWW with HLC | Stored client id under a lock; diff acknowledgement; `DocChanged` marker; documents in replica sync. |
| 3 | 1:1 conversations | No | Append-only log of immutable messages plus per-message merge state (`conversations/merge.rs` already does this) | ILM source `(cid, device, ReplicaId)`; account log with replica cursors; durable event log; HLC on edits and deletes. |
| 4 | Reactions | 1:1 no; node channels yes | 1:1: LWW element map keyed `(reactor, emoji)`. Node: server-stored, absolute op | Swap `at` for the HLC stamp; no broadcast exclusion. |
| 5 | Read markers | 1:1 no; node channels yes | Max-register | Node: `cursor = max(cursor, seq)`; gate coalesces to the maximum. |
| 6 | Node channel messages | Yes | Server-sequenced append log | `seq: u64` per channel under the room lock; read by `since_seq`. |
| 7 | Peer groups | Unverified | Group-sequencer order; backlog cursor per reading store | Min-cursor retention inside `GroupMailLimits`; one committer per member (the seat). |
| 8 | Workspace tree and node metadata | Yes | Server-sequenced, per-field LWW by arrival, `expected_rev` precondition | `rev` per node; `expected_rev` required for `mdx_content`; `Resync` on lag; one row per node. |
| 9 | Roles and permissions | Yes | Serialised transactions, compare-and-set on a per-role revision | Add revisions starting at 1. |
| 10 | Settings | No | Per-field LWW map with HLC stamps, account data in the node | Field deltas; localStorage becomes a cache. |
| 11 | RE-VFS | No | Bytes immutable; index a per-path LWW map with tombstones | Tombstones with a `gc_floor`; Web Lock around read-modify-write. |
| 12 | App state, calendar, canvases | KV yes | Server-sequenced LWW per key with optional `if_rev` | Canvases do not exist yet; see below. |
| 13 | Calls, presence, contacts, stored-session list | — | Ephemeral, or server-sequenced with a client cache | Per edge / per window; selection moves into the window. |

### Notes per class

**Class 1.** The lease is per `(document, account, ReplicaId, DocClientSlot)`; the node issues
slots, one per live window per document. A reopen gets the same id back with the highest clock
the relay holds for it. Invariant: one client id has one live writer and its clock never
restarts. Stored data needs no migration; existing author bindings stay.

**Class 2.** There is no server to lease ids. The resume point is the maximum of the strict
reservation and the peer's highest clock from the hello.

**Class 3.** `ConversationEvent` gets its seq inside the write's critical section, closing the
plausible out-of-order announce in `conversations/engine.rs:142-168`. The window inbox
becomes a bounded log (existing limits: 1,024 frames and 4 MiB per peer, 16 MiB per account, 7
days) with resolution entries, so a new window does not replay an already-answered prompt.

**Class 5.** `set_group_read_cursor` overwrites unconditionally today
(`kernel/transaction/group_chat_store.rs:50-62`), so a stale window moves everyone's ticks
backwards. A max-register cannot express "mark as unread"; no such operation exists in the
types, and if it is wanted it must be a separate LWW register. Migration: each stored cursor's
message id resolves to its seq.

**Class 8.** No CRDT: tree-move CRDTs exist to solve cycle detection without a sequencer, and
we have one in `lock_nodes`. **Fractional indexing is deferred**: there is no reorder operation
to serve. When reorder ships, use an `order_key` string per child, ties broken by node id, and
have the sequencer re-key duplicates.

**Class 9.** The at-least-one-role-manager guard is a global invariant, and no merge can keep
it. An admin editing from a stale view must get a conflict, not silently revert another admin.

**Class 10.** Migration: the agent's current record is the seed. A browser's differing local
values are dropped, not pushed. Cost: a few dozen fields at about 24 B of stamp each.

**Class 11.** Tombstones solve the resurrection bug, where a replica that missed a `RemoveFile`
re-adds the entry on the next merge. They stay consistent with the earlier lesson that
deletions are explicit and never inferred: a tombstone is the explicit record. A tombstone is
dropped once every registered replica has acknowledged past it; every merge exchange carries a
`gc_floor`. The "directory beats file" rule stays.

**Class 12.** `storage.node.authored` is single-writer per account, not per connection, so two
tabs of one author still race; the sequencer decides. **Canvases**, when built: an LWW map per
`(object, property)`, a fractional z-order key, tombstones, and a `cdoc` fragment for co-edited
text in a shape. One object per key fits the 256 KiB value limit, but the 2,048-key limit caps
object count and needs a deliberate decision.

**Class 13.** A call belongs to `(PairEdgeId, WindowId)`. "Answered elsewhere" is
first-accept-wins. Contacts, the device directory and the sign-in record are server-sequenced;
clients hold a cache and never write a whole copy back, which removes the stale-copy loss of
2026-12-20 by construction.

## 5. What must hold after the change

| Invariant | Enforced by |
|---|---|
| One sequence per `(cid, device, ReplicaId)`, with the counter persisted beside its outbox | ILM source key; I23 |
| One live writer per CRDT client id; clocks never restart | Slot lease, local lock, `ClockReuse` rejection |
| A cursor commits with its effects | Store transaction (I13) |
| Read cursors never move backwards | Max-merge on seq |
| No LWW comparison on a bare wall clock | HLC stamp type; no raw timestamp compare |
| Global invariants are checked only by a sequencer | Roles and tree stay server-side |
| Nothing mutable is copied between stores, only merged | `ReplicaId` never copied |

## 6. Amendments from the session design (§10)

- **Document client ids.** Write-ahead clock reservation under I23. With a relay, the resume
  point is the maximum of the reservation and the relay's highest clock. A relay or peer that
  receives `(client, clock)` with different content rejects it with `ClockReuse`. On
  `ReplicaForked`, `ReplicaRolledBack` or `WindowForked`, pending ops are re-encoded under a
  new client id.
- **HLC stamps and LWW.**
  - A store issues stamps from `max(wall, last issued)`, with its counter reserved under I23,
    and never advances past `wall + max_skew` because of a remote stamp.
  - Equal stamps are ordered by the hash of the value.
  - A bad stamp is retracted, not out-stamped: each LWW key has a grow-only retraction set.
  - Foreign writes (RE-VFS peer-pair trees) are admitted only at or below the counter-stamp of
    the carrying sync message.
- **Reactions.** Server exclusion is removed; the acting window drops its echo.
- **Tree.** One row per node with `rev` and delta fetch (D9, no longer optional).
- **Stamp migration happens where the data is (V37).** 1:1 conversations, reactions, settings
  and the RE-VFS index live in client stores; their stamps are converted in the store
  migration. Only server-held data is converted by the server pass.

## 7. Tests owed

Each with a negative control ([test-plan.md](test-plan.md)):

- Property tests that every merge is commutative, associative and idempotent, including
  retraction sets and equal stamps.
- Two independent replicas converging, per class.
- A lagging second reader losing nothing after the first reader acks.
- A stale connection failing to regress a read cursor.
- A device with its clock in 2030 retracts; a later edit from another device wins.
