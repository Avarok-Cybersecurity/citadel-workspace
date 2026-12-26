# The account log, mail keys and chat delivery

Part of the [0.13 design](README.md). Covers §5.5, §7 and §8.

## 7. The account log

One log per account in the SDK server (`proto/account_log/`). It replaces the SDK mailbox
(`peer/mailbox.rs`, a destructive take-and-ack queue that the first device to log in consumes)
and the kernel's device mailbox (one cursor per device; `ack` deletes).

### 7.1 Shape

```
LogEntry { log_epoch, seq, audience: Device(DeviceId) | Account,
           origin: Option<(DeviceId, ReplicaId)>,
           kind: PeerMail { from } | OwnCopy | Signal,
           idem: (origin replica, source, id, audience)?,
           mail_key_epoch?, collapse_key?, wake: bool, migrated: bool,
           body, appended_at_ms }
Replica  { replica, device, replica_no, kind, acked, attach chain, last_seen_ms }
```

- Sealed bodies always have audience `Device(d)`. An own-copy is one entry per other device.
- Audience `Account` exists only for unsealed server signals: `Expired`, `FrameRefused`,
  `SecurityNotice`, `DeviceEnrolledMarker`.
- The cursor is owned by the `ReplicaId`, not by the connection. An edge carries the cursor of
  the store it serves.

### 7.2 Append

- **One request, both logs, one transaction (closes V22).** A send is a single
  `AppendBatch { peer entries, own copies }`.
  - When both accounts are on the same server, which is every account of a tenant, the server
    applies both logs in one storage transaction.
  - Each side is roster-checked. The result reports each side separately.
- **Append is idempotent.** The server keys every entry by
  `idem = (origin replica, source, id, audience)` for `log_retention`. A retry returns the
  first result and creates no second entry.
- **Per-target settlement.** The outbox row holds `peer_settled` and `own_settled`, each
  retried on its own.
  - A `RosterStale` on the own-copy side leaves `own_settled` false and is retried after a
    directory fetch.
  - The message is shown as sent when `peer_settled` is true. The row is closed only when both
    are.
- **Roster check.** In the transaction the server refuses with `RosterStale { head }` unless
  the batch covers exactly the recipient's non-dormant devices, each at its newest mail-key
  epoch or, within `mail_key_overlap`, the previous one. For each dormant device skipped it
  records `skipped_since`.
- **Enrolment is a log event.** `DeviceEnrolledMarker` at seq S, written with the directory
  entry. Every append after S includes the new device.
- **Only durable frames are accepted** (§8.2).
- **Collapse.** A new entry with the same (origin account, audience, collapse key) replaces an
  earlier one.
- **Wake (closes V51).**
  - `wake = false` for receipts, own-copies and collapse replacements.
  - **Two levels.** A per-(origin account, device) bucket (`wake_rate_per_origin`) under the
    per-device ceiling (`wake_rate`).
  - **Reserved share.** `wake_reserved` of the device ceiling is kept for call invites and for
    origins that have not woken this device within `wake_fair_window`, least-recently-woken
    first.
  - **Coalescing.** While a wake is outstanding (sent and not yet answered by an attach from
    that device), further appends spend no token and send no wake.
- **Quota is split.** `log_max_bytes` and `log_max_entries` are divided into shares per kind;
  inside `PeerMail`, a share per origin account. Shares are sized from measured rows and bytes
  per message, including the signature (D12).

### 7.3 Read

- The Log stream starts after `AttachConfirm`. The node presents `(log_epoch, cursor)`, and
  `legacy_cursor` once.
- The server answers `LogHead { log_epoch, floor, head, storage_incarnation }` or
  `LogGap { floor, ackers }`.
- `LogGap` is sent when:
  - the cursor is below the lowest seq the server can still serve for that audience;
  - the cursor is below the server's recorded `acked`;
  - the cursor is **above the head, or the epoch differs** (the server was restored);
  - the device was skipped while dormant.
- **One send position per stream.** `LogEntries { prev, entries }` in seq order, filtered by
  audience, under stream credit, generated lazily.
- `LogAck { through }` is sent only after a strict commit (I23). It is persisted by the server
  at most once per `log_ack_persist_interval` and at stream close.

### 7.4 Retention and expiry

An entry is deleted when either holds:

1. It is older than `log_retention`.
2. At least one durable replica of its audience has acked it, and every durable replica of its
   audience that attached within `retention_ack_idle` has acked it.

- Zero replicas never count as "all acked".
- **Expiry is reported.** An `Expired { source, id }` goes to the sender's log when an entry is
  deleted without an ack from any replica of its audience, when its audience device is revoked
  while it waits, or when its epoch is declared `MailKeyLost`.
- On quota, entries acked by at least one durable replica are evicted oldest-first within the
  share; if that is not enough the append is refused to that sender.
- Retention runs on a DO alarm.

### 7.5 Gap, sync debt and replica sync

- On `LogGap` the replica writes `SyncDebt { from, to, since, ackers }` in the transaction that
  moves its cursor.
- A debt is cleared only when a merge covering that range commits. A node resumes every open
  `SyncDebt` and `KeyDebt` at start and on every sibling presence change.
- While a debt is open the UI says so, naming the other device. If no sibling can ever cover
  it, the debt closes as a reported loss.
- **Replica sync** runs over a Bulk stream on loopback or a same-account pair edge. Its hello
  names `applied_through` and both `DirHead`s. It covers:
  - conversations: per-conversation version vectors and seq ranges;
  - **1:1 chat documents: per-document state vectors and diffs (V25)**;
  - settings, the RE-VFS index, and the retraction sets of [data-sync.md](data-sync.md);
  - for a `stale_origin` store, the sibling's delivered-id frontier per conversation.
- A newly enrolled device waits for a sibling at or beyond the enrolment marker.

## 5.5 Mail keys

Closes R4, V9, V13, V14, V40. Log bodies are sealed to per-device KEM keys that rotate.

**Sealing validity is separate from the rotation duty.**

- `MailKey.rotate_by` obliges the *holder* to publish a successor at its next admission after
  that time.
- **For senders, a device's newest published epoch stays valid until that device publishes a
  successor.** A phone that is off for a month can still be sealed to.
- The roster check also accepts the previous epoch for `mail_key_overlap` after a rotation, so
  an honest rotation never refuses an in-flight send.

**A rotation and its wraps are one transaction (V13).**

- The rotating replica submits `MailKey { epoch e+1 }` together with a wrap of the new private
  key for every registered, non-retired replica of the device that is `Current` and stepped-up.
- The server appends the entry and stores the wraps in one transaction. It refuses a `MailKey`
  whose wrap set does not cover exactly that replica set (`WrapsIncomplete { replicas }`).
- A replica verifies a fetched wrap against the public key in the signed `MailKey` entry before
  use, so the server cannot substitute a key.

**A replica that arrives later rotates; it does not wait (V9, V13).** A replica that registers,
or steps up after a bump, immediately publishes epoch e+1 with wraps for all current replicas.
For epochs it lacks:

- An entry sealed to an epoch the replica does not hold becomes a durable
  `ParkedEntry { reason: Undecryptable }`, plus a `KeyDebt { device, epoch }`, written in the
  transaction that moves the cursor (I13).
- Any sibling replica holding that epoch wraps it on demand, for every epoch still inside its
  retention. A `KeyDebt` is also cleared by replica sync.
- An open `KeyDebt` is shown like a `SyncDebt`: "Some messages may be missing on this device
  until <other device> is online."

**A lost epoch is declared (V13).** If every replica that held epoch e is gone, any replica of
the device signs `MailKeyLost { device, epoch }` (when it holds a `KeyDebt` for e and every
sibling registered at e is retired or has answered "not held"). The server then emits `Expired`
to the sender of every retained entry sealed to that epoch. Senders re-seal. Nothing is settled
and then unreadable (I21).

**Dormant devices (V14, V40).** A device is `Dormant` when it has no key that can be sealed to:
it is `Suspended`; or its newest epoch is `MailKeyLost` with no successor; or the server
reports it idle past `retention_ack_idle` *and the account has at least one device that is not
dormant*.

- Senders and the roster check exclude dormant devices. One sleeping tablet does not block
  mail to the same person's phone.
- The server records `skipped_since[d] = S` for each dormant device it skipped. A returning
  device gets `LogGap { from: S, ackers }`, writes a `SyncDebt`, and publishes a new epoch
  before it is counted current again.
- An account whose devices are all idle is never dormant by idleness. Senders seal to each
  device's newest key and the entries wait up to `log_retention`.

**Rotation schedule.** Every `mail_key_rotation`, at once on every `AuthBump`, and on replica
arrival. **Deletion.** A replica deletes an epoch's private key once a successor is published,
`log_retention` has passed since, and its cursor is beyond the last entry sealed to it.
**Epoch 0** is the 0.12 static mailbox key, valid until the device's first 0.13 admission
publishes epoch 1.

## 8. Chat delivery

### 8.1 Send and receive

**Source.** An ILM source is `(cid, device, ReplicaId)`. Its counter is persisted beside the
outbox and reserved ahead with strict durability. A node sends nothing before an admission in
this process lifetime is confirmed. Two agents on one device can no longer collide, so the
takeover "settle" renumbering is deleted.

**Every log frame is signed inside the seal (closes V7; D12).**

```
frame      = { sender: (cid, device, ReplicaId), id, class, recipient_cid,
               sender DirHead, sender's view of recipient DirHead, body }
frame_sig  = ML-DSA(sender device key,
               TranscriptHash("citadel/0.13/log/frame-sig", sender cid,
                 [sender, id, class, recipient_cid, both DirHeads, H(body)]))
sealed     = KEM-seal(recipient device mail key,
               ad = "citadel/0.13/log/seal" ‖ recipient (cid, device) ‖ mail_key_epoch,
               frame ‖ frame_sig)
```

- One signature per message, repeated inside each per-device sealed copy (about 3.3 kB each).
- This applies to messages, edits, deletes, receipts and own-copies alike.
- The pair-edge fast-path copy is the byte-identical sealed frame.

**Receive.**

1. Open the seal.
2. Verify `frame_sig` against a device that is `Current` in the directory at the named head.
   Fetch the tail first if needed; park if the fetch fails.
3. **Only then** consult `(source, id)` (I24). A hit with the same body hash is a duplicate. A
   hit with a different body hash is answered `FrameRefused { IdReuse }` to the sender, who
   re-sources the message under a fresh id.
4. A frame whose signature fails is discarded and counted (`ForgedFrame`), and occupies no id.

**Send.** One `AppendBatch`: one sealed copy per non-dormant recipient device and one own-copy
per other own device. If a pair edge to any endpoint of the recipient is open, the same sealed
frame also goes on its Chat stream.

**Two-level dedupe.** Transport by authenticated `(source, id)`; application by stable message
id. **Stale messages (V38).** A receiver refuses a `Durable` frame whose message timestamp is
below the conversation's cleared or retention watermark, with `FrameRefused { BelowWatermark }`.
**Agent event log.** The window inbox becomes the node-local durable event log; its seq is
assigned inside the conversation write's critical section.

### 8.2 Durability classes

| Class | Frames | Path |
|---|---|---|
| `Durable` | messages, edits, deletes, missed-call records | Log, plus pair-edge fast path. In the per-source id sequence. |
| `Coalesced` | delivered and read receipts; `DocChanged { document, vector hash }` | Log with a `collapse_key`, `wake = false`. One cumulative frame per conversation or document per `receipt_interval`. Merged by max. |
| `Ephemeral` | call signals, typing, document awareness, sync hellos, 1:1 document diffs while both ends are live | Pair edge, or the non-persisted Signal relay. Never logged. A call invite to an offline device is a wake-only signal with a TTL. |

**1:1 document state has a guaranteed path (closes V25).** Live diffs stay ephemeral; a
`Coalesced` `DocChanged` marker tells offline devices a document moved; same-account replica
sync carries document state vectors; and a device that cannot satisfy a marker from a sibling
opens a Sync pair edge to an endpoint that advertised that vector. Edits acknowledged only by a
replica that is later wiped, with no sibling and no peer holding them, are lost; the retirement
UI says so.
