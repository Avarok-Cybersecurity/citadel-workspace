# The account directory and enrolment

Part of the [0.13 design](README.md). Covers §5.3 and §5.4. The directory replaces the
separately versioned device roster, replica roster and revocation list.

## 5.3 The account directory

Closes R1, R10, R13, R14, V2–V5, V24, V47. One signed hash chain per account per `ResetEpoch`.

```
DirEntry { cid, reset_epoch, seq, prev_hash, body, signer, sig }
body:  Genesis { root key, legacy_keys: [key] }
     | LegacyKeyLink { legacy key, sig by that key over (cid, root key) }
     | RootRotated { new root }                         -- signed by the old root
     | DeviceEnrolled { device, certificate, via: Approved | Recovery | LegacyAuto }
     | DeviceRekeyed { device, new certificate, since_seq }
     | DeviceRevoked { device }
     | AuthBump { auth_epoch }
     | ReplicaRegistered { device, replica, replica_no, replica KEM key }
     | ReplicaRetired { device, replica_no, reason }
     | MailKey { device, epoch, KEM key, rotate_by }
     | MailKeyLost { device, epoch }
     | Checkpoint { state, root_history }                -- root-signed only
Reset { cid, reset_epoch + 1, new Genesis }              -- starts a new chain
FreshHead { cid, reset_epoch, head_seq, head_hash, not_after, signer, sig }   -- not in the chain
```

**One sequencer.** The server appends only by compare-and-set on `prev_hash`, under the account
write turn. A loser gets `DirectoryConflict { head }` and retries.

**No removal by omission.** State is the fold of the entries.

**Who may sign.**

| Entry | Signer |
|---|---|
| `Genesis`, `RootRotated`, `DeviceEnrolled`, `DeviceRekeyed`, `DeviceRevoked`, `Checkpoint` | The account root. |
| `LegacyKeyLink` | The legacy key it names. |
| `AuthBump` | The device that made the change, on a stepped-up edge. |
| `ReplicaRegistered`, `MailKey`, `MailKeyLost` | That device, while `Current`. |
| `ReplicaRetired` | That device, or any `Current` device on a stepped-up edge. |
| `FreshHead` | The root (signed on the primary), or a `Current` device. |

**Device states in the fold.**

- `Current`.
- `Suspended`: an `AuthBump` at seq N suspends every device until a `DeviceRekeyed` for it
  appears.
  - A suspended device's old key signs nothing that peers accept from seq N on: no `MailKey`,
    no replica entry, no seat claim, no pair key exchange, no frame.
  - A suspended device is `Dormant` for sealing.
- `Revoked`.

**Re-certification after a bump (V3).**

- **The primary** holds the root. At its step-up it signs its own `DeviceRekeyed`, and also a
  `RootRotated`, since it may itself be the copied store. Peers accept a `RootRotated` signed by
  the root they pin without any prompt.
- **A certified non-primary device** generates its new key and sends a rekey request.
  - The request carries a MAC under
    `approval_key = KDF(OPRF output, "citadel/0.13/dir/rekey-approval" ‖ auth_epoch)`.
  - Every device that stepped up with the new password can compute that key; the server cannot
    without the password.
  - A device holding the root signs `DeviceRekeyed` automatically for a request whose MAC
    verifies. No human step.
- **A device that stepped up with a passkey only** cannot produce that MAC. It is re-certified
  through the existing approve flow, and is `Suspended` until then: it can use the workspace,
  but not end-to-end data.
- A thief holding the old device key does not know the new password, so is never re-certified,
  whatever the server does.

**Recovery and root loss (V2).**

- **`RootRotated`** hands the root to a new key while the old root exists.
- **`Reset`** is for a lost root. The server accepts one only on an admission proved by the
  account's recovery factor. It assigns `reset_epoch + 1`, monotone.
  - The new chain starts from a new `Genesis` with no devices. Every device of the old chain is
    thereby revoked, and the old chain accepts no further entry.
  - **Peers treat a `Reset` as the existing "key changed" event, never as equivocation.** They
    show it once, apply the workspace's trust policy (hold sends until acknowledged in Strict;
    continue with a notice otherwise), pin the new chain, close pair edges on the old chain,
    and re-seal unsettled outbox rows to the new devices.
  - The account's own `Uncertified` devices are certified by the new root through the approve
    flow from the recovered device.
- A server can fabricate a `Reset`. That is the same exposure as today's key-change event and
  is met by the same notice and verification ([security.md](security.md) §13.4).

**Verification and conflict resolution (V4).** A peer accepts entries that extend the head it
holds. When it is shown two different entries at one seq, it resolves by authority, not by
arrival:

1. A root-signed entry beats a device-signed entry at the same seq.
2. A branch is invalid if it contains an entry signed by key K at or after seq s, where the
   other branch has a root-signed `DeviceRevoked` or `DeviceRekeyed` that ends K at or before s.
3. If both branches survive, the root has two valid continuations. The peer raises
   `DirectoryEquivocation`, closes pair edges, holds sends, and requires the user's key-change
   acknowledgement. It never keeps "the branch seen first".

**Heads travel with everything (V4).** Every ILM frame, pair rekey, `SeatClaim` and
replica-sync hello carries the sender's own `DirHead` and its view of the receiver's, as
`(reset_epoch, seq, hash)`. The copy in a log frame is inside the signature.

- A higher seq, or a different hash at an equal seq, makes the receiver fetch the tail: from
  the peer directly when a pair edge exists, otherwise from the server.
- A node that holds proof of a newer head but cannot obtain its entries holds its sends to that
  account and raises `DirectoryWithheld`.

**Freshness is off the chain (V24).**

- `FreshHead` is one overwritable signed statement per signer, at most 16 per account. It is
  served with the head and exchanged on pair rekeys. The chain advances only on membership or
  key changes.
- **A device does not vouch for itself.** Device d is *fresh* for a relying peer if an
  unexpired `FreshHead` matching the peer's head is signed by the root, or by a `Current`
  device other than d. A single-device account's device is the primary and signs with the root.
- Freshness is required for pair edges. For log sealing it is required only while some device
  of the account has been seen within `fresh_validity` (D14).

**Checkpoints and pruning (V5, V24).**

- Only a root-signed `Checkpoint` is a trust root. It names `prev_hash` and `seq`, carries the
  folded state, and carries `root_history`, every `RootRotated` of this reset epoch.
- A peer accepts a checkpoint if it folded the chain up to it itself, or if the checkpoint is
  signed by a root reachable from the root it pins through `root_history`.
- A peer with no history fetches from `Genesis` or from the newest root-signed checkpoint.
  There are no device-signed checkpoints.
- The primary writes a checkpoint every 256 entries. The server may prune entries behind the
  newest checkpoint older than `directory_prune_age`. A peer whose head is behind the pruned
  point re-verifies from that checkpoint.

**Append limits (V47)**, enforced in the compare-and-set:

| Entry | Limit per device |
|---|---|
| `MailKey` | Once per `mail_key_rotation / 2`, plus one each for an `AuthBump`, a new replica of that device, and a `MailKeyLost`. |
| `ReplicaRegistered` | `replica_register_rate`, and the replica caps. |
| `AuthBump` | `auth_bump_rate` per account. |
| `FreshHead` | Once per `directory_refresh / 2` per signer. It is overwritten, not appended. |
| Everything else | `directory_append_rate` per account. |

A refused append is `DirectoryThrottled { retry_after_ms }`. Signature verification of appended
entries is charged to the account CPU bucket.

**Bounded.** State is at most 16 devices × 12 replicas.

## 5.4 Enrolment and never-enrolled accounts

Closes R35, V17, V29, V33.

- Every 0.13 node holds a device key. A node without one cannot complete a `Full` admission.
- **Never-enrolled accounts are enrolled during Phase A, on 0.12.**
  - The Phase A page drives the existing 0.12 enrol path (`device_roster` enrol and issue) for
    each kept session, under its live authenticated session.
  - At the flip such a node already holds a device key, a certificate and a per-device bundle,
    so its `LegacyResume` maps to a certified device and it gets in with no password.
- **Fallback for a store that missed that.** A never-enrolled account with `auth_epoch = 1` may
  complete `mode: Enrol` on a `LegacyResume`. This is as strong as the 0.12 stay-signed-in
  credential it replaces.
- **The FIRST_DEVICE alias (V17).** Migration step M1 records, per never-enrolled account, that
  the `FIRST_DEVICE` audience, the legacy cursor and the legacy ILM source belong to the device
  created by `Enrol`. The alias is written in the same transaction as `Genesis`. Migrated mail
  addressed to `FIRST_DEVICE` is read by device 1. Later-enrolled devices get the block through
  `SyncDebt`.
- **Which store becomes device 1.** Deterministic where possible: the installed agent if one
  holds the account on that computer, otherwise the store whose legacy cursor matches the
  server's, otherwise the first to enrol.
- **Second stores of the same account (V33).** A second browser profile, or an agent on another
  machine.
  - Inside `legacy_resume_window`, a store that presents a valid `LegacyResume` or proves
    possession of a legacy signing key is enrolled automatically as a further device,
    `via: LegacyAuto`, signed by device 1 when it is next online.
  - Until that signature exists the store is `Uncertified`.
  - The device list shows "Added automatically during the upgrade", with a Remove button.
  - This trusts the 0.12 server's word once (D13).
- **`Genesis` and the keys peers pin (V17, V33).** `p2p_signing_key_or_draw` draws a key per
  client record, so two stores of one account may hold different keys, and peers pinned
  whichever they met.
  - `Genesis.legacy_keys` lists every legacy key fingerprint that the Phase A report collected
    for the account.
  - A store holding a legacy key other than the root signs a `LegacyKeyLink` when it enrols.
  - **A peer accepts `Genesis` silently** if the root is the key it pinned, or if a
    `LegacyKeyLink` signed by the key it pinned is in the chain.
  - Otherwise it shows the key-change prompt. It never parks silently.
  - Phase A reports how many accounts have more than one legacy key, so the size of this case
    is known before the flip.
- **After the window**, every further node is enrolled by the pairing approve flow or by
  recovery, and is `Uncertified` until then. An `Uncertified` edge is restricted to the
  workspace (`App`, `Doc`), `ListEdges` and the enrolment exchange. The UI says: "Finish
  setting up this device. Open Citadel on <device 1> and approve it."
- A 0.13 edge is never admitted as `FIRST_DEVICE`.
- Two stores that already share one device identity on one computer stay one device with two
  replicas.
